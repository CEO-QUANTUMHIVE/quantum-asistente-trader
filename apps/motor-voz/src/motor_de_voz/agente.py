"""El worker de LiveKit: cablea el motor con una sala y arranca la conversacion.

Este archivo no tiene logica de negocio. Arma la sesion con los proveedores
que corresponden al motor configurado y la enciende.

QUIEN ES EL AGENTE sale de `AGENTE_PROMPT` (o del archivo que apunte
`AGENTE_PROMPT_ARCHIVO`). Un solo prompt, un solo agente. Si tu producto
necesita muchos agentes distintos en un mismo worker —cada uno con su
identidad, su voz y sus datos— eso no vive aca: vive en el repo de la fabrica
de agentes, que averigua quien atiende cada sala y le pasa el prompt ya armado.

Aca el motor hace una sola cosa y la hace bien: habla.
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from collections.abc import Awaitable, Callable
from datetime import datetime, timezone
from typing import Any

from livekit import rtc
from livekit.agents import (
    Agent,
    AgentServer,
    AgentSession,
    JobContext,
    JobExecutorType,
    MetricsCollectedEvent,
    NOT_GIVEN,
    StopResponse,
    ModelSettings,
    SpeechCreatedEvent,
    UserInputTranscribedEvent,
    cli,
    metrics,
    room_io,
    llm,
)

from motor_de_voz import (
    aprendizaje,
    cierres,
    herramientas_escritorio,
    imagen,
    memoria as memoria_mod,
    memoria_racional,
    modalidad,
    motores,
    notas_del_turno,
    recuerdos,
    superherramientas,
    vectores,
    vision,
    vista_grafico,
    eco,
)
from motor_de_voz import afirmaciones, episodios, episodios_neon, evaluar_backtest, llamada_rechazada, memoria_herramientas, sala, seleccion_herramientas
from motor_de_voz.bots import herramientas as bots_herramientas
from motor_de_voz.config import cargar
from motor_de_voz.transformaciones import normalizar_para_voz

logger = logging.getLogger("motor-de-voz")



class Agente(Agent):
    """El agente que atiende la sala.

    Recibe el prompt ya armado. No lo construye: quien decide que dice el
    agente es el producto que usa este motor, no el motor.
    """

    def __init__(
        self,
        instructions: str,
        saludo: str,
        tools: list | None = None,
        imagen_actual: Callable[[], Awaitable[rtc.VideoFrame | None]] | None = None,
        modo_aprendizaje: aprendizaje.ModoAprendizaje | None = None,
        chat_ctx: llm.ChatContext | None = None,
        llm_vision: llm.LLM | None = None,
        vision_lista: bool = True,
        edad_cuadro: Callable[[], float | None] | None = None,
        pantalla_compartida: Callable[[], bool] | None = None,
        leer_dibujos: Callable[[], Awaitable[list | None]] | None = None,
    ) -> None:
        kwargs: dict = {"instructions": instructions, "tools": tools or []}
        if chat_ctx is not None:
            kwargs["chat_ctx"] = chat_ctx
        super().__init__(**kwargs)
        self._saludo = saludo
        self._imagen_actual = imagen_actual
        self._modo_aprendizaje = modo_aprendizaje
        # El modelo del modo ensenanza (ver `motores.llm_de_vision`). None =
        # el mismo LLM de la sesion, con o sin vision.
        self._llm_vision = llm_vision
        # Si ese modelo puede ver la captura (ver `vision.py`). Si no, no se le
        # manda y la nota del turno se lo dice: antes describia sin ver.
        self._vision_lista = vision_lista
        self._edad_cuadro = edad_cuadro
        self._pantalla_compartida = pantalla_compartida
        self._leer_dibujos = leer_dibujos
        self._edad_imagen: float | None = None
        self._cuadro_viejo = False
        self._dibujos_previos: dict[str, dict] | None = None
        self._dibujos_turno: list[str] = []
        self._ultimo_dicho = ""
        self._dicho_en: float | None = None
        # El filtro contra lo inventado (ver `afirmaciones.py`), si esta prendido.
        self.vigia: afirmaciones.Vigia | None = None
        self.foto = imagen.FotoDelTurno()
        # La memoria filtrada (ver `recuerdos.py`). `fijos` ya van en el
        # prompt; por turno se suman los que se parecen al mensaje.
        self.banco: recuerdos.Banco | None = None
        self.fijos: set[int] = set()
        self._relacionados: list[str] = []
        # Los temas de charlas anteriores (ver `episodios.py`). Se cargan en
        # segundo plano: hasta que llegan, los turnos van sin temas.
        self.temas: episodios.BancoTemas | None = None
        self.inicio_sesion = datetime.now(timezone.utc)
        self._temas_turno: list[str] = []
        self._vector_turno: list[float] | None = None
        # Por pedido van solo las herramientas del tema (ver `seleccion_herramientas`).
        self.seleccion = seleccion_herramientas.Seleccion()

    async def on_enter(self) -> None:
        """Lo primero que dice al entrar alguien.

        Es una instruccion, no un texto literal: el modelo la interpreta y
        saluda con sus palabras. Un texto fijo suena a contestador.
        """
        if self._saludo.strip():
            self.session.generate_reply(instructions=notas_del_turno.como_aviso(self._saludo))

    def llm_node(
        self,
        chat_ctx: llm.ChatContext,
        tools: list[llm.Tool],
        model_settings: ModelSettings,
    ):
        """Garantiza que el pedido al LLM lleve al menos un mensaje del usuario.

        El saludo de `on_enter` sale sin ningun mensaje del usuario: solo el
        system con las instrucciones. gpt-oss lo acepta, pero la plantilla de
        Qwen (Groq) lo rechaza con 400 "No user query found in messages" y la
        sesion queda muda desde el primer turno. Se agrega un mensaje sobre una
        copia, asi no queda en el historial ni se guarda en la memoria.

        Tambien pega la nota del turno (ver `notas_del_turno`), sobre otra
        copia: si la respuesta se va a escuchar y si hay o no imagen. Que se
        escucha lo dice el mismo interruptor que decide si hay TTS
        (`output.audio_enabled`, ver `modalidad.py`).
        """
        # El saludo y el aviso de operacion cerrada llegan como turno del
        # usuario, marcados como aviso de la app (ver `notas_del_turno`). Lo
        # de abajo queda para cualquier otro turno sin mensaje del usuario.
        chat_ctx = notas_del_turno.avisos_como_mensaje(chat_ctx)
        if not any(m.role == "user" for m in chat_ctx.messages()):
            chat_ctx = chat_ctx.copy()
            chat_ctx.add_message(role="user", content="(La persona acaba de entrar a la sala.)")
        chat_ctx = notas_del_turno.pegar_en(
            chat_ctx,
            hablada=self.session.output.audio_enabled,
            pantalla_posible=self._imagen_actual is not None,
            vision=self._con_vision(),
            recuerdos=self._relacionados,
            temas=self._temas_turno,
            modelo_ve=self._vision_lista,
            edad_imagen=self._edad_imagen,
            cuadro_viejo=self._cuadro_viejo,
            dibujos=self._dibujos_turno,
        )
        tools = self._herramientas_del_turno(chat_ctx, tools)
        if self._llm_vision is not None and self._con_vision():
            modelo = self._llm_vision
            return llamada_rechazada.corregir(
                lambda ctx: self._llm_node_con(modelo, ctx, tools, model_settings), chat_ctx
            )
        return llamada_rechazada.corregir(
            lambda ctx: Agent.default.llm_node(self, ctx, tools, model_settings), chat_ctx
        )

    def _herramientas_del_turno(self, chat_ctx: llm.ChatContext, tools: list[llm.Tool]) -> list[llm.Tool]:
        texto = ""
        for m in reversed(chat_ctx.messages()):
            if getattr(m, "role", None) == "user":
                texto = next((p for p in getattr(m, "content", None) or [] if isinstance(p, str)), "")
                break
        usadas = [
            str(getattr(item, "name", ""))
            for item in (getattr(chat_ctx, "items", None) or [])[-12:]
            if getattr(item, "type", None) == "function_call"
        ]
        elegidas = self.seleccion.elegir(tools, texto, usadas, self._vector_turno)
        logger.info("herramientas del turno | %d de %d | grupos=%s", len(elegidas), len(tools),
                    ",".join(sorted(self.seleccion.activos())) or "-")
        return elegidas

    def _con_vision(self) -> bool:
        """Modo ensenanza: el boton Aprender prende la vision (ver `aprendizaje.usa_vision`)."""
        return self._modo_aprendizaje is not None and aprendizaje.usa_vision(self._modo_aprendizaje.activo)

    async def _llm_node_con(
        self,
        modelo: llm.LLM,
        chat_ctx: llm.ChatContext,
        tools: list[llm.Tool],
        model_settings: ModelSettings,
    ):
        """Lo mismo que `Agent.default.llm_node`, con otro LLM.

        Se elige al armar cada respuesta: prender o apagar Aprender cambia el
        modelo desde el turno siguiente, sin cortar la sesion.
        """
        tool_choice = model_settings.tool_choice if model_settings else NOT_GIVEN
        async with modelo.chat(
            chat_ctx=chat_ctx,
            tools=tools,
            tool_choice=tool_choice,
            conn_options=self.session.conn_options.llm_conn_options,
        ) as stream:
            async for chunk in stream:
                yield chunk

    async def buscar_recuerdos(self, mensaje: llm.ChatMessage) -> None:
        """Lo de la memoria que va en este turno: recuerdos y temas.

        Recuerdos: los que se parecen a este mensaje y no estan ya en el
        prompt. Si todavia no hay mas que los fijos, ni se buscan.

        Temas: los de charlas anteriores que se parecen al mensaje, mas los
        ultimos (ver `episodios.para_el_turno`). Nunca el historial entero.

        La busqueda es local (vectores en memoria del proceso): unos 20 ms, sin
        ir a Neon. Un solo vector para las dos.
        """
        self._relacionados = []
        self._temas_turno = []
        self._vector_turno = None
        banco = self.banco
        con_recuerdos = banco is not None and len(banco) > len(self.fijos)
        con_temas = self.temas is not None and len(self.temas) > 0
        con_herramientas = self.seleccion.indice is not None
        if not (con_recuerdos or con_temas or con_herramientas):
            return
        texto = next((p for p in mensaje.content if isinstance(p, str)), "")
        vector: list[float] | None = None
        if texto.strip() and vectores.compartido.listo:
            try:
                vector = await vectores.compartido.vector(texto)
            except Exception:
                logger.exception("no se pudo buscar en la memoria para este turno")
        self._vector_turno = vector
        if con_recuerdos and banco is not None and vector is not None:
            self._relacionados = [r.texto for r, _ in banco.relacionados(texto, vector) if r.id not in self.fijos]
        if con_temas and self.temas is not None:
            # Sin vector igual van los ultimos temas: "lo de la otra vez" no
            # depende del modelo de vectores.
            self._temas_turno = episodios.para_el_turno(
                self.temas, vector, datetime.now(timezone.utc), self.inicio_sesion, texto
            )

    async def on_user_turn_completed(
        self, turn_ctx: llm.ChatContext, new_message: llm.ChatMessage
    ) -> None:
        """El camino hablado. Solo corre cuando el turno vino del STT."""
        del turn_ctx
        oido = getattr(new_message, "text_content", None) or ""
        desde = None if self._dicho_en is None else time.monotonic() - self._dicho_en
        if eco.es_eco(oido, self._ultimo_dicho, desde):
            # Era su propia voz colada por el microfono (ver `eco.py`): no se contesta.
            logger.warning("eco: se ignoro una transcripcion igual a lo que dijo el asistente | %s", oido[:120])
            raise StopResponse()
        await self.mirar_si_lo_piden(new_message)

    def dijo(self, texto: str) -> None:
        """Lo ultimo que dijo el asistente, para reconocer su eco (ver `eco.py`)."""
        self._ultimo_dicho = texto
        self._dicho_en = time.monotonic()

    async def mirar_si_lo_piden(self, mensaje: llm.ChatMessage) -> None:
        """Le adjunta al mensaje el cuadro actual de la ventana compartida.

        **Solo en modo ensenanza (boton Aprender prendido)**, y ahi siempre
        que haya pantalla compartida, no cuando una lista de palabras adivina
        que la persona queria que mire. Fuera de ese modo no va ninguna
        captura: precios, velas y dibujos salen de las herramientas de MT5 y
        TradingView (diseno de Sergio, 19/12/2026).

        Esa lista existio y no funcionaba, porque no puede funcionar: "que
        vez" con z, "marcame las veces que se salio de las bandas", "hay
        alguna posibilidad de scalping" son todos pedidos de mirar y ninguno
        se parece al anterior. Cada vez que fallaba, el modelo no decia "no
        veo": describia el grafico igual, con numeros de turnos anteriores.
        Llego a decir "el RSI esta en 42" con un 30,30 en pantalla, porque el
        42 era de veinte minutos antes.

        Adivinar la intencion con `in` sobre un string es el error de fondo.
        Quien sabe si el mensaje habla del grafico es el modelo, y para
        saberlo necesita verlo: dandole el cuadro siempre, la pregunta
        desaparece en vez de contestarse mal.

        Sale barato porque la foto dura un solo turno (ver `imagen.py`): son
        1196 tokens por turno mientras se comparte, y nunca se acumulan.

        Cuando no hay cuadro, el aviso de "no estas viendo la pantalla" ya no
        depende de `pide_ver_grafico`: el 2026-12-14 "ahora ves?" no matcheo,
        el modelo no recibio aviso y contesto "ahora si, me llega la
        pantalla". Lo pone `notas_del_turno` en cada turno sin imagen.

        `_imagen_actual` es async y puede tardar un momento en vez de leer
        una variable ya lista: si la pantalla se acaba de compartir, el
        primer cuadro de video puede no haber llegado todavia (negociacion
        WebRTC + decodificar el primer frame no es instantaneo). Sin esperar
        ese momento, quien comparte y pregunta enseguida --el caso mas
        comun-- se encontraba con "no hay ventana compartida" a pesar de
        tenerla prendida. Queja repetida de usuarios reales el 2026-08-24.
        """
        self._edad_imagen = None
        self._cuadro_viejo = False
        try:
            await self._mirar(mensaje)
        finally:
            if self.vigia is not None:
                self.vigia.respaldo_visual(
                    imagen=any(getattr(p, "type", None) == imagen.TIPO_IMAGEN for p in mensaje.content),
                    dibujos=bool(self._dibujos_turno),
                )

    async def _mirar(self, mensaje: llm.ChatMessage) -> None:
        await self.buscar_recuerdos(mensaje)
        await self.mirar_dibujos()
        if self._modo_aprendizaje is not None:
            self._modo_aprendizaje.inyectar_en(mensaje)
        # Sin modo ensenanza no se manda la pantalla: todo sale de los datos.
        if self._imagen_actual is None or not self._con_vision():
            return
        # Un modelo que no ve imagenes no recibe la captura (ver `vision.py`).
        if not self._vision_lista:
            return
        cuadro = await self._imagen_actual()
        if cuadro is None:
            self._cuadro_viejo = bool(self._pantalla_compartida and self._pantalla_compartida())
            return
        self._edad_imagen = self._edad_cuadro() if self._edad_cuadro else None
        mensaje.content.append(
            llm.ImageContent(
                image=cuadro,
                inference_width=1280,
                inference_height=720,
                inference_detail="high",
            )
        )
        self.foto.pegada_en(mensaje)

    async def mirar_dibujos(self) -> None:
        """Lo que la persona dibujo en TradingView desde el turno anterior.

        Pedido de Sergio (21/12/2026): "yo le tengo que hacer un dibujo y me
        tiene que decir, ahi vi que dibujaste tal cosa". Una foto no alcanza
        para eso (el modelo marcaba mal el 50 %), los puntos del dibujo si:
        mientras se comparte pantalla o esta Aprender, en cada turno se leen los
        dibujos y lo nuevo va en la nota. Sin TradingView no pasa nada.
        """
        self._dibujos_turno = []
        if self._leer_dibujos is None:
            return
        mirando = self._con_vision() or bool(self._pantalla_compartida and self._pantalla_compartida())
        if not mirando:
            return
        try:
            actuales = await asyncio.wait_for(self._leer_dibujos(), timeout=1.5)
        except Exception:  # noqa: BLE001 - lento o sin TradingView: el turno sigue sin la nota
            return
        if actuales is None:
            return
        self._dibujos_turno = vista_grafico.cambios(self._dibujos_previos, actuales)
        self._dibujos_previos = {d["id"]: d for d in actuales}

    async def preparar_escrito(self, texto: str) -> llm.ChatMessage:
        """Arma el mensaje del camino escrito, con foto si la piden.

        Devuelve un ChatMessage y no el texto pelado porque `generate_reply`
        usa el objeto tal cual cuando no es un str, y sobre ese objeto se
        puede adjuntar la imagen.
        """
        mensaje = llm.ChatMessage(role="user", content=[texto])
        await self.mirar_si_lo_piden(mensaje)
        return mensaje


# Medido en este motor: importar livekit y los plugins cuesta 440 MB, el modelo
# VAD 16 MB mas, y cada conversacion apenas 12 MB. O sea que el costo es casi
# todo fijo y se paga UNA vez por proceso.
#
# Por eso estos tres parametros no se dejan en su default:
#
# - num_idle_processes tiene prod_default=4, o sea cuatro procesos esperando
#   trabajo a 470 MB cada uno: 1,9 GB parado sin atender a nadie. En una
#   maquina chica se muere antes de la primera llamada.
# - job_executor_type=THREAD hace que las sesiones compartan el proceso y con
#   el los 470 MB. Con procesos, cada sesion los pagaria de nuevo.
# - job_memory_warn_mb viene en 1000, mas que la RAM de una VM chica entera:
#   avisa cuando ya es tarde.
#
# En una app de escritorio, donde hay una sola conversacion a la vez, estos
# valores son los correctos y no hay nada que tocar.
server = AgentServer(
    job_executor_type=JobExecutorType.THREAD,
    num_idle_processes=int(os.environ.get("AGENTE_PROCESOS_OCIOSOS", "0")),
    job_memory_warn_mb=int(os.environ.get("AGENTE_AVISO_MEMORIA_MB", "600")),
    port=int(os.environ.get("AGENTE_HTTP_PORT", "8081")),
)


@server.rtc_session(agent_name=os.environ.get("LIVEKIT_AGENT_NAME", "quantum-trader"))
async def entrypoint(ctx: JobContext) -> None:
    config = cargar()
    ctx.log_context_fields = {"room": ctx.room.name, "motor": config.motor}

    # Se imprime la config al arrancar cada sesion: sin esto no hay forma de
    # saber a simple vista si el worker esta corriendo el codigo nuevo o quedo
    # con el viejo porque no se reinicio.
    logger.info(
        "sesion nueva | motor=%s | voz=%s speed=%s temp=%s | voz_gemini=%s voz_openai=%s",
        config.motor,
        config.fish_voice_id[:12] or "(default)",
        config.fish_speed,
        config.fish_temperature,
        config.gemini_voice,
        config.openai_voice,
    )

    # En livekit-agents 1.x el connect dejo de ser automatico: antes JobContext
    # se conectaba solo y el entrypoint podia tocar ctx.room.local_participant
    # de una. Ahora si no se llama explicitamente, local_participant tira
    # "cannot access local participant before connecting" la primera vez que
    # se lo usa (p. ej. register_rpc_method mas abajo).
    # La conexion a Neon se abre ya, en paralelo con entrar a la sala y esperar
    # al participante: es lo mas lento antes del saludo.
    mem: memoria_mod.Memoria | None = None
    precalentando: asyncio.Task[Any] | None = None
    if config.database_url:
        mem = memoria_mod.Memoria(config.database_url)
        precalentando = asyncio.create_task(asyncio.to_thread(mem.precalentar))

    await ctx.connect()

    participante: rtc.RemoteParticipant | None = None
    if mem is not None or config.herramientas_escritorio:
        participante = await sala.esperar_participante(ctx)
        if participante is None:
            if precalentando is not None:
                precalentando.cancel()
            return

    # Memoria persistente en Neon (Postgres). Si DATABASE_URL no esta puesto,
    # el agente arranca sin memoria y cada sesion empieza limpia -- igual que
    # antes de agregar este modulo.
    #
    # IMPORTANTE: memoria.py usa psycopg SINCRONICO. Llamar sus metodos de
    # frente desde el entrypoint asyncio congela el event loop durante el
    # handshake TLS + queries a Neon -- resultado: la sesion se cuelga entre
    # "sesion nueva" y "memoria cargada", el heartbeat de LiveKit se muere y
    # el saludo nunca sale. Por eso cada llamada va en asyncio.to_thread.
    contexto_mem: memoria_mod.Contexto | None = None
    if mem is not None:
        try:
            # El esquema se asegura adentro de cargar_contexto, en la misma
            # consulta: cada ida y vuelta a Neon es saludo demorado.
            if participante is None:
                participante = await ctx.wait_for_participant()
            if precalentando is not None:
                await precalentando
            contexto_mem = await asyncio.to_thread(
                mem.cargar_contexto,
                identidad=participante.identity,
                nombre_usuario=participante.name or participante.identity,
                sala=ctx.room.name,
                limite_mensajes=0,
                con_recuerdos=True,
            )
            logger.info(
                "memoria cargada | usuario=%s mensajes_previos=%d estrategias=%d conv=%d",
                participante.identity,
                len(contexto_mem.ultimos_mensajes),
                len(contexto_mem.estrategias),
                contexto_mem.conversacion_id,
            )
        except Exception:
            # Si Neon falla (red, credenciales, timeout), no se cuelga la
            # sesion: arranca sin memoria y el agente contesta igual. El motivo
            # queda en el log para diagnosticar despues.
            logger.exception("memoria no disponible, sigo sin ella")
            mem = None
            contexto_mem = None

    # Los motores de voz a voz generan el habla directamente: no pasan por
    # texto, asi que no tiene sentido normalizarles el texto ni darles TTS.
    extras: dict = {}
    if config.motor == "pipeline":
        # El TTS lee literal: sin esto pronuncia "24/7" como "24 septimo".
        # Pedirselo al LLM no alcanza — falla, y el error sale al aire.
        extras["tts_text_transforms"] = [
            "filter_markdown",
            "filter_emoji",
            normalizar_para_voz,
        ]

    # Por que se toca la interrupcion:
    #
    # El default de livekit-agents es `min_words: 0`, o sea que alcanza UNA
    # palabra para callar al agente. Y Whisper, cuando le llega ruido o el
    # propio audio del agente colado por el microfono, no devuelve vacio:
    # alucina una palabra suelta que suena a algo ("gracias", "subtitulos").
    # Con el default esa palabra inventada interrumpe al agente y despues lo
    # hace contestarle a la nada — que es el sintoma de "se escucha a si mismo
    # y se responde solo".
    #
    # Pidiendo dos palabras, un fragmento alucinado ya no alcanza.
    # `resume_false_interruption` viene prendido de fabrica: si se callo por
    # una interrupcion que no era, retoma en vez de quedarse mudo.
    #
    # Y la generacion anticipada se apaga. livekit-agents la trae prendida:
    # apenas llega la transcripcion final le pide la respuesta al LLM, ANTES
    # de `on_user_turn_completed`. Esa respuesta sale sin la foto de la
    # pantalla, que se pega recien ahi, y livekit la usa igual porque el
    # texto no cambio (`agent_activity.py`, compara transcripcion y contexto,
    # no el contenido del mensaje). Con la pantalla compartida, el modelo
    # contestaba de voz sin haberla visto. Ahorra poco: el 2026-12-14 la
    # decision de fin de turno llego 0,3 s despues de la transcripcion.
    extras["turn_handling"] = {
        "interruption": {
            "min_words": int(os.environ.get("AGENTE_PALABRAS_INTERRUPCION", "2")),
            "min_duration": float(os.environ.get("AGENTE_DURACION_INTERRUPCION", "0.6")),
            # La pausa por "falsa interrupcion" pausaba la voz con cualquier
            # ruido y la retomaba a los 2 s: sonaba a que se trababa (ver
            # `eco.py`, 21/12/2026). Apagada salvo que se pida.
            "resume_false_interruption": os.environ.get("AGENTE_REANUDAR_FALSA_INTERRUPCION", "0") == "1",
        },
        "preemptive_generation": {"enabled": False},
    }

    # livekit corta en 3 llamadas por respuesta; leer la cuenta, el precio y
    # preparar la orden ya son tres, y el pedido quedaba por la mitad.
    session: AgentSession = AgentSession(**motores.componentes(config), max_tool_steps=6, **extras)
    # Charla completa a un archivo local, para auditar (QH_GUARDAR_CHARLA=1).
    from motor_de_voz import auditoria

    auditoria_charla = auditoria.enganchar(session)

    # Filtro contra lo inventado (ver `afirmaciones.py`): si dice que hizo algo
    # sin haber llamado a una herramienta en ese turno, se corrige enseguida.
    vigia: afirmaciones.Vigia | None = None
    if afirmaciones.activo():
        vigia = afirmaciones.Vigia()

        @session.on("function_tools_executed")
        def _contar_herramientas(ev: Any) -> None:
            llamadas = list(getattr(ev, "function_calls", None) or [])
            vigia.herramientas(len(llamadas), [str(getattr(c, "name", "")) for c in llamadas])

        @session.on("conversation_item_added")
        def _vigilar_afirmaciones(ev: Any) -> None:
            item = getattr(ev, "item", ev)
            rol = getattr(item, "role", None)
            texto = getattr(item, "text_content", None) or ""
            if rol == "user" and not str(texto).startswith(notas_del_turno.MARCA_AVISO):
                vigia.mensaje_de_la_persona()
            elif rol == "assistant" and texto:
                correccion = vigia.revisar(str(texto))
                if correccion:
                    logger.warning("afirmo algo sin herramienta: %s", str(texto)[:160])
                    if auditoria_charla is not None:
                        auditoria_charla.anotar("afirmacion_sin_herramienta", texto=str(texto))
                    session.generate_reply(instructions=notas_del_turno.como_aviso(correccion))
    if auditoria_charla is not None:
        logger.info("charla guardada en %s", auditoria_charla.ruta)

    # Con SIN_VOZ=1 no hay TTS en los componentes: livekit exige apagar
    # tambien el output de audio, si no al llegar la respuesta intenta llamar
    # a `tts_node` igual y revienta el turno con RuntimeError. Escrito va por
    # chat de texto, no se pierde nada.
    if config.sin_voz:
        session.output.set_audio_enabled(False)

    @session.on("metrics_collected")
    def _metricas(ev: MetricsCollectedEvent) -> None:
        metrics.log_metrics(ev.metrics)

    async def registrar_uso() -> None:
        logger.info(f"Uso de la sesion: {session.usage}")

    ctx.add_shutdown_callback(registrar_uso)

    ultimo_cuadro: rtc.VideoFrame | None = None
    # El ultimo cuadro con la hora en que llego: al dejar de compartir se
    # borra, y uno viejo no se manda (ver `vision.py`).
    cuadro_vivo = vision.CuadroVivo()
    tareas_video: set[asyncio.Task[None]] = set()
    tracks_video_activos = 0
    llego_un_cuadro = asyncio.Event()

    # Segundos que se espera un primer cuadro cuando la pantalla se acaba de
    # compartir. Leer `ultimo_cuadro` directamente sin esto fallaba justo en
    # el caso mas comun: compartir y preguntar enseguida. La negociacion
    # WebRTC y decodificar el primer frame de video no son instantaneos, y
    # antes no habia ninguna espera -- si el cuadro no habia llegado todavia,
    # la respuesta era "no hay ventana compartida" con la pantalla prendida.
    ESPERA_PRIMER_CUADRO_S = float(os.environ.get("AGENTE_ESPERA_PRIMER_CUADRO_S", "3"))

    async def consumir_video(track: rtc.Track) -> None:
        nonlocal ultimo_cuadro
        stream = rtc.VideoStream(track, capacity=1)
        try:
            async for evento in stream:
                ultimo_cuadro = evento.frame
                cuadro_vivo.nuevo(evento.frame)
                llego_un_cuadro.set()
        finally:
            await stream.aclose()

    def al_suscribir_track(track: rtc.Track, *_args: object) -> None:
        nonlocal tracks_video_activos
        if track.kind != rtc.TrackKind.KIND_VIDEO:
            return
        # Se cuenta ACA, sincronico, no adentro de consumir_video: esa
        # corrutina recien arranca en la proxima vuelta del loop de eventos
        # (create_task no ejecuta nada al toque). Contarlo alla dejaba una
        # ventana angosta donde ya habia un track suscrito pero
        # tracks_video_activos seguia en 0.
        tracks_video_activos += 1

        def al_terminar(_t: asyncio.Task[None]) -> None:
            nonlocal tracks_video_activos, ultimo_cuadro
            tracks_video_activos -= 1
            tareas_video.discard(_t)
            if tracks_video_activos <= 0:
                ultimo_cuadro = None
                cuadro_vivo.limpiar()

        tarea = asyncio.create_task(consumir_video(track))
        tareas_video.add(tarea)
        tarea.add_done_callback(al_terminar)

    ctx.room.on("track_subscribed", al_suscribir_track)

    async def obtener_cuadro() -> rtc.VideoFrame | None:
        """El cuadro actual, esperando un instante si recien empezo a compartir.

        No es `lambda: ultimo_cuadro`: eso lee una variable en el momento
        exacto en que se pregunta, sin importarle si el video esta a mitad
        de camino de llegar. Si hay un track de video suscrito pero todavia
        ningun cuadro decodificado, vale la pena esperar unos segundos antes
        de decir "no veo nada" -- la persona SI esta compartiendo, el cuadro
        esta en camino.
        """
        if tracks_video_activos == 0:
            return None
        max_s = vision.cuadro_max_s()
        if ultimo_cuadro is not None:
            return cuadro_vivo.fresco(max_s)
        llego_un_cuadro.clear()
        try:
            await asyncio.wait_for(llego_un_cuadro.wait(), timeout=ESPERA_PRIMER_CUADRO_S)
        except TimeoutError:
            return None
        return cuadro_vivo.fresco(max_s)

    async def cerrar_video() -> None:
        for tarea in list(tareas_video):
            tarea.cancel()
        if tareas_video:
            await asyncio.gather(*tareas_video, return_exceptions=True)

    ctx.add_shutdown_callback(cerrar_video)

    prompt = config.prompt
    tools = []
    if config.herramientas_escritorio:
        if participante is None:
            participante = await ctx.wait_for_participant()
        prompt = f"{prompt}\n\n{herramientas_escritorio.INSTRUCCIONES}"
        if config.herramientas_trader:
            prompt = f"{prompt}\n\n{herramientas_escritorio.instrucciones_trader()}"
        tools = herramientas_escritorio.para(
            ctx.room.local_participant,
            participante.identity,
            trader=config.herramientas_trader,
        )
        if config.herramientas_trader:
            tools.extend(
                superherramientas.registrar(
                    ctx.room.local_participant,
                    participante.identity,
                )
            )
            tools.extend(
                bots_herramientas.registrar(
                    ctx.room.local_participant,
                    participante.identity,
                    lambda texto: session.generate_reply(instructions=notas_del_turno.como_aviso(texto)),
                )
            )
            # Python puro, no pasa por la app: lee el informe del probador.
            tools.extend(evaluar_backtest.registrar())
            # Fabrica de estrategias: proponer, filtrar y subir de etapa.
            from motor_de_voz.fabrica import herramientas as fabrica_herramientas

            tools.extend(fabrica_herramientas.registrar(ctx.room.local_participant, participante.identity))
            # Fractales, swings, tendencia, Fibonacci y dibujos: de los datos, no de una foto.
            tools.extend(vista_grafico.registrar(ctx.room.local_participant, participante.identity))

    seleccion = seleccion_herramientas.Seleccion()
    if tools and not seleccion.todas:
        tools.append(seleccion_herramientas.herramienta(seleccion))

    modo_aprendizaje = aprendizaje.ModoAprendizaje()

    @ctx.room.local_participant.register_rpc_method("quantum.agente.modo")
    async def _cambiar_modo(data: rtc.RpcInvocationData) -> str:
        return modo_aprendizaje.recibir(data.payload)

    # Memoria: estrategias y recuerdos filtrados al prompt. Ya NO se cargan los
    # ultimos mensajes de sesiones anteriores: volvian con basura incluida (el
    # 2026-12-14, una cuenta de MT5 inventada por el agente). Lo que vale de la
    # persona sale de `recuerdos`, que aprende solo de lo que ella dice.
    banco: recuerdos.Banco | None = None
    aprendiz: recuerdos.Aprendiz | None = None
    tareas_memoria: set[asyncio.Task[Any]] = set()
    tareas_aprender: set[asyncio.Task[Any]] = set()
    if contexto_mem:
        if contexto_mem.estrategias:
            prompt = prompt + memoria_racional.bloque_estrategias(contexto_mem.estrategias)
        if mem is not None and contexto_mem.hay_recuerdos:
            try:
                banco, aprendiz = memoria_racional.armar(
                    mem,
                    contexto_mem.agente_id,
                    contexto_mem.recuerdos,
                    vectores.compartido,
                    config.groq_api_key,
                )
                prompt = prompt + recuerdos.bloque_para_prompt(banco.fijos())
                logger.info("recuerdos cargados | vivos=%d", len(banco))
            except Exception:
                # Sin el filtro, la sesion sigue con la memoria de siempre.
                # El motivo queda en el log.
                logger.exception("recuerdos no disponibles, sigo sin ellos")
        elif mem is not None:
            logger.warning("recuerdos no disponibles: la tabla no se pudo crear (ver 'esquema de memoria')")

    agente = Agente(
        prompt,
        config.saludo,
        tools,
        imagen_actual=obtener_cuadro if config.herramientas_trader else None,
        modo_aprendizaje=modo_aprendizaje,
        llm_vision=motores.llm_de_vision(config),
        vision_lista=motores.vision_disponible(config),
        edad_cuadro=cuadro_vivo.edad_s,
        pantalla_compartida=lambda: tracks_video_activos > 0,
        leer_dibujos=(
            (lambda: vista_grafico.leer_dibujos_crudo(ctx.room.local_participant, participante.identity))
            if config.herramientas_trader and participante is not None
            else None
        ),
    )
    agente.seleccion = seleccion
    agente.vigia = vigia

    # Para reconocer su propia voz colada por el microfono (ver `eco.py`), y
    # para medir en la PC por que la voz se corta.
    @session.on("conversation_item_added")
    def _recordar_lo_dicho(ev: Any) -> None:
        item = getattr(ev, "item", ev)
        if getattr(item, "role", None) == "assistant":
            texto = getattr(item, "text_content", None) or ""
            if texto:
                agente.dijo(str(texto))
            if getattr(item, "interrupted", False):
                logger.info("voz cortada: el asistente fue interrumpido | dijo=%s", str(texto)[-80:])

    @session.on("agent_false_interruption")
    def _falsa_interrupcion(ev: Any) -> None:
        logger.info("voz: falsa interrupcion (ruido tomado como habla) | retomo=%s", getattr(ev, "resumed", None))
    if banco is not None:
        agente.banco = banco
        agente.fijos = {r.id for r in banco.fijos()}

    # La charla va a una transcripcion en memoria del proceso; de ahi salen
    # los temas (`episodios.py`), cada tanto y al cerrar. La charla cruda ya no
    # se guarda en Neon. Si la memoria no esta configurada esto se saltea.
    if mem and contexto_mem:
        conv_id = contexto_mem.conversacion_id
        ultima_respuesta = ""
        charla = episodios.Transcripcion()
        tareas_resumen: set[asyncio.Task[Any]] = set()
        almacen_temas = episodios_neon.TemasEnNeon(config.database_url, contexto_mem.agente_id)
        banco_temas = episodios.BancoTemas()
        cronista = episodios.Cronista(
            banco_temas,
            vectorizar=vectores.compartido.vector,
            preguntar=memoria_racional.preguntador_groq(config.groq_api_key),
            guardar=almacen_temas,
        )

        async def _cargar_temas() -> None:
            # En segundo plano: el saludo no espera esto. Si Neon falla, la
            # sesion sigue sin temas y el motivo queda en el log.
            try:
                for tema in await almacen_temas.cargar():
                    banco_temas.poner(tema)
                agente.temas = banco_temas
                logger.info("temas de charlas cargados | %d", len(banco_temas))
            except Exception:
                logger.exception("temas de charlas no disponibles, sigo sin ellos")

        tarea_temas = asyncio.create_task(_cargar_temas())
        tareas_memoria.add(tarea_temas)
        tarea_temas.add_done_callback(tareas_memoria.discard)

        async def _resumir() -> None:
            try:
                await cronista.resumir(charla)
            except Exception:
                # El tramo queda pendiente: entra en el proximo resumen.
                logger.exception("no se pudo resumir la charla")

        async def _aprender(texto: str, contexto: str) -> None:
            assert aprendiz is not None
            try:
                await aprendiz.procesar(texto, contexto)
            except Exception:
                logger.exception("el filtro de memoria fallo con este mensaje")

        @session.on("conversation_item_added")
        def _al_agregar_item(ev: Any) -> None:
            nonlocal ultima_respuesta
            item = getattr(ev, "item", ev)
            rol = getattr(item, "role", None)
            contenido = getattr(item, "text_content", None) or str(getattr(item, "content", "") or "")
            if not (rol and contenido.strip()):
                return

            # La charla entra siempre a la transcripcion; aprender (recuerdos
            # nuevos) solo con el boton Aprender prendido, y solo de lo que
            # dice el usuario. Ver `aprendizaje.que_guardar`.
            aprender, a_la_charla = aprendizaje.que_guardar(str(rol), modo_aprendizaje.activo)
            if rol == "assistant":
                ultima_respuesta = contenido
            if aprender and aprendiz is not None:
                tarea_aprender = asyncio.create_task(_aprender(contenido, ultima_respuesta))
                tareas_aprender.add(tarea_aprender)
                tarea_aprender.add_done_callback(tareas_aprender.discard)
            if not a_la_charla:
                return
            charla.agregar(str(rol), contenido)
            if rol == "user" and charla.toca_resumir() and not tareas_resumen:
                tarea_resumen = asyncio.create_task(_resumir())
                tareas_resumen.add(tarea_resumen)
                tarea_resumen.add_done_callback(tareas_resumen.discard)

        async def _terminar_de_aprender() -> None:
            # Al cortar la sesion, livekit cierra el executor de este loop: lo
            # que quedaba por aprender fallaba con "Executor shutdown has been
            # called" y se perdia (2026-12-16). Se espera un rato antes.
            pendientes = [t for t in tareas_aprender if not t.done()]
            if not pendientes:
                return
            if not vectores.compartido.listo:
                logger.warning(
                    "la sesion termina con %d mensajes por aprender y el modelo de vectores todavia no esta listo",
                    len(pendientes),
                )
            _, colgadas = await asyncio.wait(pendientes, timeout=30)
            if colgadas:
                logger.warning("se pierden %d mensajes sin aprender al cerrar la sesion", len(colgadas))

        ctx.add_shutdown_callback(_terminar_de_aprender)

        async def _resumir_al_cerrar() -> None:
            # Lo que quedo sin resumir desde el ultimo tramo. Mismo plazo que
            # el aprendizaje: al cortar, livekit cierra el executor del loop.
            try:
                await asyncio.wait_for(_resumir(), timeout=30)
            except asyncio.TimeoutError:
                logger.warning("se pierde el ultimo tramo de la charla: el resumen no termino a tiempo")

        ctx.add_shutdown_callback(_resumir_al_cerrar)

        async def _cerrar_conv() -> None:
            try:
                await asyncio.to_thread(mem.cerrar_conversacion, conv_id)
            except Exception:
                logger.exception("no se pudo cerrar la conversacion en la memoria")

        ctx.add_shutdown_callback(_cerrar_conv)

    # Lo escrito se contesta escribiendo, lo hablado hablando. Ver
    # `modalidad.py`: el interruptor apaga el TTS, no solo la pista de audio.
    # `preparar` es lo que le da ojos al camino escrito: arma el mensaje del
    # usuario con la foto adjunta, igual que hace el camino hablado.
    modal = modalidad.RespuestaModal(preparar=agente.preparar_escrito)

    # El audio vuelve apenas la persona habla, aunque el ultimo mensaje haya
    # sido escrito. Se engancha en este evento y no en `on_user_turn_completed`
    # porque los motores de voz a voz no pasan por ese metodo: sin esto, quien
    # escribiera una vez se quedaba sin voz para el resto de la sesion.
    @session.on("user_input_transcribed")
    def _volvio_la_voz(_ev: UserInputTranscribedEvent) -> None:
        modal.al_hablar(session)

    # La foto del grafico dura un solo turno: cuando la respuesta termina --con
    # sus llamadas a herramientas incluidas, que es cuando el SpeechHandle se da
    # por hecho-- se saca del historial. Ver `imagen.py`: si se queda, se
    # re-manda en cada pedido que sigue y el modelo termina mirando cinco fotos
    # del mismo chart sin saber cual es la de ahora.
    @session.on("speech_created")
    def _foto_de_un_solo_turno(ev: SpeechCreatedEvent) -> None:
        ev.speech_handle.add_done_callback(lambda _: agente.foto.olvidar())

    # La app avisa cuando se cierra una operacion que nadie anoto: el agente
    # pregunta setup y emocion y lo anota en la bitacora. Ver `cierres.py`.
    @ctx.room.local_participant.register_rpc_method("quantum.agente.cierre")
    async def _operacion_cerrada(data: rtc.RpcInvocationData) -> str:
        instruccion = cierres.instrucciones(data.payload)
        if instruccion is None:
            return json.dumps({"ok": False, "motivo": "aviso sin operaciones"})
        session.generate_reply(instructions=notas_del_turno.como_aviso(instruccion))
        return json.dumps({"ok": True})

    await session.start(
        agent=agente,
        room=ctx.room,
        room_options=room_io.RoomOptions(
            text_input=room_io.TextInputOptions(text_input_cb=modal.al_escribir),
        ),
    )

    # El modelo de vectores se carga despues de arrancar: importarlo traba el
    # loop unos cientos de ms y la primera vez se baja (235 MB). Nada de eso
    # tiene que demorar el saludo.
    if banco is not None and not vectores.compartido.listo and not (tools and not seleccion.todas):
        tarea = asyncio.create_task(vectores.compartido.precalentar())
        tareas_memoria.add(tarea)
        tarea.add_done_callback(tareas_memoria.discard)

    # Las herramientas en la memoria vectorial (ver `memoria_herramientas`):
    # mientras se arma el indice, se eligen por grupos de palabras.
    if tools and not seleccion.todas:
        async def _indice_de_herramientas() -> None:
            try:
                if not vectores.compartido.listo:
                    await vectores.compartido.precalentar()
                if not vectores.compartido.listo:
                    return
                almacen = memoria_herramientas.HerramientasEnNeon(config.database_url) if config.database_url else None
                seleccion.indice = await memoria_herramientas.cargar(tools, vectores.compartido, almacen)
            except Exception:
                logger.exception("no se pudo armar la memoria de herramientas; sigo por grupos de palabras")

        tarea = asyncio.create_task(_indice_de_herramientas())
        tareas_memoria.add(tarea)
        tarea.add_done_callback(tareas_memoria.discard)


if __name__ == "__main__":
    cli.run_app(server)
