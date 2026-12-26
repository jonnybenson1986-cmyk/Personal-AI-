# Set-up for a Python run in the sandbox (worker.js): what to install, how charts are kept, and
# how errors are shown. Runs in a namespace of its own, apart from the user's code.
import asyncio, importlib.util, os, sys, traceback

os.makedirs("/work", exist_ok=True)
os.chdir("/work")
sys.path.insert(0, "/work")

# Packages whose name isn't the one they're imported by. (Most common ones come with Pyodide.)
NAMES = {
    "docx": "python-docx", "pptx": "python-pptx", "dotenv": "python-dotenv", "fpdf": "fpdf2", "slugify": "python-slugify",
    "barcode": "python-barcode", "xlsxwriter": "XlsxWriter", "Levenshtein": "levenshtein", "markdown_it": "markdown-it-py",
    "ics": "ics", "jwt": "PyJWT", "faker": "Faker", "wordcloud": "wordcloud",
}
# Asked for by other packages only once they're used.
ALONG = [("read_excel", "openpyxl"), ("to_excel", "openpyxl"), ("ExcelWriter", "openpyxl"), ("to_markdown", "tabulate"), ("read_html", "lxml"), ("read_html", "html5lib")]
NOT_HERE = {"tkinter", "turtle", "pygame", "PyQt5", "PyQt6", "PySide6", "kivy", "tensorflow", "torch", "selenium", "playwright", "psutil", "pyautogui", "sounddevice", "pyaudio", "psycopg2", "win32com"}


def others(code, local):
    """What the code needs that isn't installed yet."""
    from pyodide.code import find_imports

    local = set(local)
    try:
        wanted = [n for n in find_imports(code) if n not in local]
    except SyntaxError:
        return []
    names = []
    for n in wanted:
        if n in sys.stdlib_module_names or n in NOT_HERE:
            continue
        try:
            if importlib.util.find_spec(n):
                continue
        except (ImportError, ValueError):
            pass
        names.append(NAMES.get(n, n))
    for use, package in ALONG:
        if use in code and not importlib.util.find_spec(package):
            names.append(package)
    return list(dict.fromkeys(names))


async def install(names):
    import micropip

    for name in names:
        try:
            await micropip.install(name)
        except Exception as e:
            why = str(e).strip().splitlines()[0][:200] if str(e).strip() else type(e).__name__
            print(f"(The package {name} can't be used here: {why})", file=sys.stderr)


keep_charts = None


def ready():
    """Charts are kept as pictures instead of opening a window."""
    global keep_charts
    if not importlib.util.find_spec("matplotlib"):
        return
    import matplotlib

    matplotlib.use("AGG")
    from matplotlib import pyplot as plt
    from matplotlib.figure import Figure

    save = Figure.savefig

    def savefig(self, *a, **k):
        self._was_saved = True
        return save(self, *a, **k)

    Figure.savefig = savefig
    count = 0

    def keep(*_, **__):
        nonlocal count
        for n in plt.get_fignums():
            figure = plt.figure(n)
            if getattr(figure, "_was_saved", False) or not figure.get_axes():
                continue
            count += 1
            while os.path.exists(f"chart-{count}.png"):
                count += 1
            save(figure, f"chart-{count}.png", dpi=130, bbox_inches="tight")
        plt.close("all")

    plt.show = keep
    Figure.show = keep
    keep_charts = keep


def tidy(error, path):
    """An error as Python prints it, without the sandbox's own part of the way there."""
    shown = traceback.TracebackException.from_exception(error)
    seen = set()

    def trim(e):
        if e is None or id(e) in seen:
            return
        seen.add(id(e))
        ours = [i for i, f in enumerate(e.stack) if f.filename.startswith("/work/")]
        if ours:
            e.stack = traceback.StackSummary.from_list(list(e.stack)[ours[0]:])
        else:
            e.stack = traceback.StackSummary.from_list([f for f in e.stack if "_pyodide" not in f.filename and f.filename != "<sandbox>"])
        trim(e.__cause__)
        trim(e.__context__)

    trim(shown)
    text = "".join(shown.format()).replace('File "/work/', 'File "')
    if isinstance(error, EOFError):
        text += "(It asked for typed input and there was none left. Give the answers in `input`, one to a line.)\n"
    if isinstance(error, ModuleNotFoundError) and error.name and error.name.split(".")[0] in NOT_HERE:
        text += f"({error.name} can't be used in this sandbox.)\n"
    return text.split("The module '")[0].rstrip() + "\n" if "is included in the Pyodide distribution" in text else text


async def run(path):
    from pyodide.code import eval_code_async

    main = sys.modules["__main__"].__dict__
    main["__file__"] = path
    sys.argv = [path]
    ok = True
    printed = [False]
    out = sys.stdout.write

    def write(text):
        printed[0] = printed[0] or bool(text)
        return out(text)

    sys.stdout.write = write
    try:
        with open(path, encoding="utf-8") as f:
            code = f.read()
        last = await eval_code_async(code, globals=main, filename=path)
        for _ in range(1000):
            left = [t for t in asyncio.all_tasks() if t is not asyncio.current_task() and not t.done()]
            if not left:
                break
            for result in await asyncio.gather(*left, return_exceptions=True):
                if isinstance(result, BaseException) and not isinstance(result, asyncio.CancelledError):
                    raise result
        # A value on the last line is shown, as a notebook would.
        if last is not None and not printed[0]:
            print(repr(last))
    except SystemExit as e:
        if e.code not in (None, 0):
            ok = False
            print(f"(It ended with exit code {e.code})" if isinstance(e.code, int) else e.code, file=sys.stderr)
    except BaseException as e:
        ok = False
        print(tidy(e, path), end="", file=sys.stderr)
    try:
        if keep_charts:
            keep_charts()
    except Exception as e:
        print(f"(A chart couldn't be drawn: {e})", file=sys.stderr)
    sys.stdout.flush()
    sys.stderr.flush()
    return ok
