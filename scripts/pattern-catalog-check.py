"""Prints the engine's pattern lists as JSON without importing the engine (no TA-Lib needed).

Used by tests/xchart-pro-autodraw.test.ts to check that the Auto Patterns catalogue matches the detectors.
"""
import ast
import json
import pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent / "services" / "quant-engine" / "app" / "patterns"


def assigned(tree: ast.Module, name: str) -> ast.AST:
    for node in tree.body:
        target = node.target if isinstance(node, ast.AnnAssign) else (node.targets[0] if isinstance(node, ast.Assign) else None)
        if isinstance(target, ast.Name) and target.id == name:
            return node.value
    raise KeyError(name)


def lit(node: ast.AST):
    if isinstance(node, ast.Dict):
        return {lit(k): lit(v) for k, v in zip(node.keys, node.values)}
    if isinstance(node, (ast.Tuple, ast.List)):
        return [lit(x) for x in node.elts if not isinstance(x, ast.Starred)]
    if isinstance(node, ast.Set):
        return sorted(lit(x) for x in node.elts)
    if isinstance(node, ast.Constant):
        return node.value
    return None


def parse(name: str) -> ast.Module:
    return ast.parse((ROOT / name).read_text())


cs, ext, ch, cx, hm = (parse(f) for f in ("candlestick.py", "candle_ext.py", "chart.py", "chart_ext.py", "harmonic.py"))
talib = lit(assigned(cs, "PATTERNS"))
cont, indec = set(lit(assigned(cs, "CONTINUATION"))), set(lit(assigned(cs, "INDECISION")))
candles = [[k, v[0], v[1], "continuation" if k in cont else "indecision" if k in indec else "reversal"] for k, v in talib.items()]
candles += [[k, v[0], v[1], v[2]] for k, v in lit(assigned(ext, "DETECTORS")).items()]
harmonics = lit(assigned(hm, "HARMONICS"))
chart = lit(assigned(ch, "SUPPORTED")) + lit(assigned(cx, "NAMES")) + [f"{n} (harmonic)" for n in harmonics] + ["AB=CD (harmonic)", "three drives (harmonic)"]
print(json.dumps({"candles": candles, "chart": chart, "harmonics": harmonics}))
