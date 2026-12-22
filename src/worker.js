// Runs Pyodide + render_core.py off the main thread.
// Messages in:  {id, project, pages, files?, clearImg?}  files: [{path, bytes}] written below /img before rendering
// Messages out: {type: "status", text} while loading, {type: "ready"}, {id, pdf: Uint8Array} or {id, error}
const root = new URL("../", self.location).href;
const post = (m, t) => postMessage(m, t || []);
try { importScripts("https://cdn.jsdelivr.net/pyodide/v0.29.3/full/pyodide.js"); } catch (e) {
  post({ type: "status", text: "Python konnte nicht geladen werden. Bitte Internetverbindung prüfen und die Seite neu laden." });
  throw e;
}
let py;

const ready = (async () => {
  const step = (n, text) => post({ type: "status", step: n, text: `Editor wird vorbereitet (${n}/4: ${text}) …` });  // named steps: a hang on a phone shows where
  step(1, "Python laden");
  py = await loadPyodide();
  step(2, "Bildbibliothek laden");
  await py.loadPackage(["pillow", "micropip"]);
  step(3, "PDF-Bibliothek installieren");
  await py.pyimport("micropip").install(["chardet-5.2.0-py3-none-any.whl", "reportlab-4.3.1-py3-none-any.whl"].map(n => root + "vendor/" + n));
  step(4, "Schriften laden");
  py.FS.mkdirTree("/app/fonts");
  const fetchBytes = async p => new Uint8Array(await (await fetch(root + p)).arrayBuffer());
  const fontFiles = ["DejaVuSans", "DejaVuSans-Bold", "DejaVuSerif", "DejaVuSerif-Bold", "Quicksand-Regular", "Quicksand-Bold", "PatrickHand-Regular", "Pacifico-Regular", "GreatVibes-Regular", "AmaticSC-Bold"];
  for (const p of ["render_core.py", "default_scenes.json", ...fontFiles.map(f => `fonts/${f}.ttf`)]) py.FS.writeFile("/app/" + p, await fetchBytes(p));
  py.runPython("import sys; sys.path.insert(0, '/app')\nimport render_core, json");
  post({ type: "ready" });
})().catch(e => { post({ type: "status", text: "Start fehlgeschlagen: " + e }); throw e; });
ready.catch(() => {});  // reported through the status line; every request below fails with the same error

function writeFiles(files, clear) {
  if (clear) { try { py.runPython("import shutil; shutil.rmtree('/img', ignore_errors=True)"); } catch {} }
  for (const { path, bytes } of files || []) {
    const full = "/img/" + path;
    py.FS.mkdirTree(full.slice(0, full.lastIndexOf("/")));
    py.FS.writeFile(full, bytes);
  }
}

// Python's zipfile does the (un)zipping, so no JS zip library is needed.
// zip: files [{path, bytes}] -> bytes;  unzip: bytes -> [{path, bytes}]
function zip(files) {
  py.runPython("import shutil; shutil.rmtree('/zip_in', ignore_errors=True)");
  for (const { path, bytes } of files) {
    const full = "/zip_in/" + path;
    py.FS.mkdirTree(full.slice(0, full.lastIndexOf("/")));
    py.FS.writeFile(full, bytes);
  }
  py.runPython(`
import os, zipfile
with zipfile.ZipFile('/out.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    for d, _, names in os.walk('/zip_in'):
        for n in names:
            full = os.path.join(d, n)
            z.write(full, os.path.relpath(full, '/zip_in'))
`);
  return py.FS.readFile("/out.zip");
}

function unzip(bytes) {
  py.FS.writeFile("/in.zip", bytes);
  const names = py.runPython(`
import shutil, zipfile
shutil.rmtree('/zip_out', ignore_errors=True)
with zipfile.ZipFile('/in.zip') as z:
    z.extractall('/zip_out')
    names = [n for n in z.namelist() if not n.endswith('/')]
names
`).toJs();
  return names.map(path => ({ path, bytes: py.FS.readFile("/zip_out/" + path) }));
}

onmessage = async ({ data: { id, type, project, pages, files, clearImg, bytes, preview } }) => {
  try {
    await ready;
    if (type === "zip") { const out = zip(files); return post({ id, bytes: out }, [out.buffer]); }
    if (type === "unzip") { const out = unzip(bytes); return post({ id, files: out }, out.map(f => f.bytes.buffer)); }
    writeFiles(files, clearImg);
    py.globals.set("project_json", JSON.stringify(project));
    py.globals.set("pages", pages);
    py.globals.set("preview", Boolean(preview));
    const pdf = py.runPython("render_core.render_pdf(json.loads(project_json), list(pages), '/img', preview=preview)").toJs();
    post({ id, pdf }, [pdf.buffer]);
  } catch (e) { post({ id, error: String(e) }); }
};
