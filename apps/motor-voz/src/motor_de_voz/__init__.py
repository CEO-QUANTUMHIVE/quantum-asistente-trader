"""El motor de voz de QuantumHive.

Tres motores intercambiables detras de una sola interfaz. Se elige con
`MOTOR=` y todo lo demas se acomoda solo.

    pipeline   Groq STT + Groq LLM + Fish TTS    voz clonada, la mas barata
    gemini     Gemini Live, voz a voz            voces de Google
    openai     OpenAI Realtime, voz a voz        voces de OpenAI, via Azure

Empeza por CLAUDE.md: esta el mapa de que pieza hace que y por donde entra
cada producto.
"""
