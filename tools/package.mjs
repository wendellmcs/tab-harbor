// Monta o pacote da extensão só com arquivos versionados no git: nada solto na pasta vai junto.
// Uso: node tools/package.mjs  ->  dist/tab-harbor-<versão>.zip   (Node 22.2 ou mais novo, por causa do crc32)
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PARTS = ["manifest.json", "background.js", "popup.html", "sidepanel.html", "options.html", "options.css", "options.js", "_locales", "lib", "content", "ui", "styles", "rules", "icons/*.png", "LICENSE", "THIRD_PARTY.md"];
const FOLDER = "tab-harbor";

export function packageFiles() {
  // --error-unmatch: uma parte que o git não conhece é erro, e não um pacote incompleto em silêncio.
  return execFileSync("git", ["ls-files", "-z", "--error-unmatch", "--", ...PARTS], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean).sort();
}
// language: a cópia fica só com esse idioma, e o navegador não tem outro para escolher. Sem ele, igual ao pacote.
export function stage(directory, language) {
  const files = packageFiles();
  if (language && !files.includes(`_locales/${language}/messages.json`)) throw new Error(`Não há textos em _locales/${language}.`);
  for (const file of files) {
    if (language && file.startsWith("_locales/") && !file.startsWith(`_locales/${language}/`)) continue;
    mkdirSync(dirname(join(directory, file)), { recursive: true });
    cpSync(join(ROOT, file), join(directory, file));
  }
  if (language) {
    const path = join(directory, "manifest.json");
    writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), default_locale: language }));
  }
  return directory;
}

// Formato zip: cabeçalho e dados de cada arquivo, depois o índice central.
function zip(entries) {
  const bodies = [];
  const index = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const path = Buffer.from(name);
    const packed = deflateRawSync(data, { level: 9 });
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0); // versão necessária
    fields.writeUInt16LE(0x0800, 2); // nomes em UTF-8
    fields.writeUInt16LE(8, 4); // deflate
    fields.writeUInt16LE(0x0021, 8); // data fixa (1980-01-01): o mesmo código gera o mesmo zip
    fields.writeUInt32LE(crc32(data), 10);
    fields.writeUInt32LE(packed.length, 14);
    fields.writeUInt32LE(data.length, 18);
    fields.writeUInt16LE(path.length, 22);
    bodies.push(Buffer.from("PK\x03\x04", "latin1"), fields, path, packed);
    const tail = Buffer.alloc(14);
    tail.writeUInt32LE(offset, 10);
    index.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), fields, tail, path);
    offset += 30 + path.length + packed.length;
  }
  const directory = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...bodies, directory, end]);
}

// Importado por outro arquivo ou por "node -e", argv[1] pode nem ser um caminho que existe.
export function isMain(url) {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url)); } catch { return false; }
}
if (isMain(import.meta.url)) {
  const { version } = JSON.parse(readFileSync(join(ROOT, "manifest.json"), "utf8"));
  const files = packageFiles();
  const output = join(ROOT, "dist", `${FOLDER}-${version}.zip`);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, zip(files.map((file) => ({ name: `${FOLDER}/${file}`, data: readFileSync(join(ROOT, file)) }))));
  console.log(`${output}\n${files.length} arquivos`);
}
