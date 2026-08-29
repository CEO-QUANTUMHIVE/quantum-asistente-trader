import re
import os

with open("apps/desktop/electron/main/trader/tradingview-desktop.ts", "r", encoding="utf-8") as f:
    text = f.read()

def extract_method(name):
    pattern = r'(?:\/\*\*[\s\S]*?\*\/[\s]*?)?(?:private\s+)?(?:async\s+)?' + name + r'\s*\('
    match = re.search(pattern, text)
    if not match: return None
    start_idx = match.start()
    idx = start_idx
    brace_count = 0
    in_string = False
    string_char = ''
    in_comment = False
    
    while idx < len(text):
        if text[idx] == '{' and not in_string and not in_comment:
            brace_count += 1
            idx += 1
            break
        idx += 1

    while idx < len(text) and brace_count > 0:
        c = text[idx]
        if not in_string and not in_comment:
            if c == '{': brace_count += 1
            elif c == '}': brace_count -= 1
            elif c in ('"', "'", '`'):
                in_string = True
                string_char = c
            elif c == '/' and idx + 1 < len(text):
                if text[idx+1] == '/':
                    in_comment = True
                    idx += 1
                elif text[idx+1] == '*':
                    in_comment = 'block'
                    idx += 1
        elif in_string:
            if c == '\\': idx += 1
            elif c == string_char: in_string = False
        elif in_comment == True:
            if c == '\n': in_comment = False
        elif in_comment == 'block':
            if c == '*' and idx + 1 < len(text) and text[idx+1] == '/':
                in_comment = False
                idx += 1
        idx += 1
        
    return text[start_idx:idx]

def transform_method(method_text, needs_evaluar=True, needs_fetch=False):
    if needs_evaluar:
        method_text = re.sub(r'this\.evaluar\(', 'evaluar(', method_text)
        method_text = re.sub(r'this\.evaluarTabs\(', 'evaluarTabs(', method_text)
        method_text = re.sub(r'this\.dibujarFigura2Puntos\(', 'dibujarFigura2Puntos(evaluar, ', method_text)
        
        # Replace method signature to accept evaluar
        method_text = re.sub(r'^(?:\/\*\*[\s\S]*?\*\/[\s]*?)?(?:private\s+)?(async\s+)?(\w+)\s*\(', 
                             r'export \1function \2(evaluar: (expr: string, awaitPromise?: boolean) => Promise<unknown>, ', method_text)
    
    # Fix empty args `export async function foo(evaluar..., )`
    method_text = re.sub(r',\s*\)', ')', method_text)
    
    return method_text

# Write files
def write_cap(file, methods):
    content = ""
    for m in methods:
        extracted = extract_method(m)
        if extracted:
            content += transform_method(extracted) + "\n\n"
    with open(f"apps/desktop/electron/main/trader/capacidades/{file}.ts", "w", encoding="utf-8") as f:
        f.write(content)

write_cap("grafico", ["estadoGrafico", "estadoMultiTemporalidad", "cambiarSimbolo", "cambiarTemporalidad", "cambiarLayout"])
write_cap("indicadores", ["agregarIndicador", "configurarIndicador", "eliminarIndicador", "alternarIndicador"])
write_cap("dibujos", ["dibujarNivel", "dibujarFigura2Puntos", "dibujarTendencia", "dibujarFibonacci", "dibujarRectangulo", "dibujarLongPosition", "dibujarShortPosition", "eliminarDibujo", "eliminarTodosLosDibujos"])
write_cap("alertas", ["crearAlerta"])

# interfaz and watchlist need `this.enviar` and `this.mundoAislado` etc.
# These use more low-level CDP calls.
# I will extract them directly here.
