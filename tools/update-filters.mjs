// Atualiza a lista de bloqueio que vai no pacote. A extensão não baixa nada: a lista muda só em uma versão nova.
// Uso: node tools/update-filters.mjs
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import "../lib/url.js";
import "../lib/dnr-rules.js";
import { isMain } from "./package.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE = "https://adaway.org/hosts.txt";
const LICENSE = "CC BY 3.0";
const LICENSE_MARK = /CC Attribution 3\.0 \(http:\/\/creativecommons\.org\/licenses\/by\/3\.0\/\)/;
const MIN_HOSTS = 5000;
// Redes de anúncio que já vinham no Tab Harbor. A AdAway lista só alguns endereços delas; aqui vale o domínio inteiro.
const OWN = [
  "doubleclick.net",
  "googlesyndication.com",
  "googleadservices.com",
  "adservice.google.com",
  "adnxs.com",
  "adsrvr.org",
  "rubiconproject.com",
  "openx.net",
  "pubmatic.com",
  "criteo.com",
  "amazon-adsystem.com",
  "adsafeprotected.com",
  "scorecardresearch.com",
  "quantserve.com",
  "zedo.com",
  "moatads.com",
  "demdex.net",
  "everesttech.net",
  "mathtag.com",
  "bluekai.com",
  "contextweb.com",
  "casalemedia.com",
  "33across.com",
  "adform.net",
  "smartadserver.com",
  "bidvertiser.com",
  "outbrain.com",
  "taboola.com",
  "yandexadexchange.net",
];
// Endereços de que muitos sites dependem. Se a lista um dia trouxer um deles, a atualização para e uma pessoa decide.
const NEEDED = [
  "www.google.com",
  "accounts.google.com",
  "apis.google.com",
  "ajax.googleapis.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "www.gstatic.com",
  "www.youtube.com",
  "i.ytimg.com",
  "www.facebook.com",
  "static.xx.fbcdn.net",
  "www.instagram.com",
  "x.com",
  "twitter.com",
  "abs.twimg.com",
  "login.microsoftonline.com",
  "login.live.com",
  "www.bing.com",
  "www.apple.com",
  "appleid.apple.com",
  "www.amazon.com",
  "www.amazon.com.br",
  "www.netflix.com",
  "open.spotify.com",
  "web.whatsapp.com",
  "www.linkedin.com",
  "www.reddit.com",
  "github.com",
  "raw.githubusercontent.com",
  "cdn.jsdelivr.net",
  "cdnjs.cloudflare.com",
  "unpkg.com",
  "challenges.cloudflare.com",
  "js.stripe.com",
  "www.paypal.com",
  "www.wikipedia.org",
  "upload.wikimedia.org",
  "www.twitch.tv",
  "discord.com",
  "hcaptcha.com",
  "s3.amazonaws.com",
  "www.mercadolivre.com.br",
  "www.globo.com",
  "www.uol.com.br",
  "www.gov.br",
];

const parents = (host) => host.split(".").map((_, index, labels) => labels.slice(index).join(".")).filter((name) => name.includes("."));

export function readHosts(text) {
  if (!LICENSE_MARK.test(text)) throw new Error("Não achei a licença CC BY 3.0 no texto: confira se é mesmo a lista e se a licença mudou.");
  const hosts = text.split("\n").map((line) => line.replace(/#.*/, "").trim().toLowerCase().split(/\s+/)).flatMap(([address, ...names]) => (["127.0.0.1", "0.0.0.0"].includes(address) ? names : [])).filter((host) => host !== "localhost");
  const invalid = hosts.filter((host) => TabHarborUrl.canonicalHostname(host) !== host.replace(/^www\./, "") || !host.includes("."));
  if (invalid.length) throw new Error(`Endereços inválidos: ${invalid.slice(0, 5).join(", ")}. Nada foi gravado: abra ${SOURCE} e veja se o formato da lista mudou.`);
  return hosts;
}
export function build(hosts) {
  const all = new Set([...OWN, ...hosts]);
  const domains = [...all].filter((host) => !parents(host).slice(1).some((name) => all.has(name))).sort();
  const blocked = new Set(domains);
  const broken = NEEDED.filter((host) => parents(host).some((name) => blocked.has(name)));
  if (broken.length) throw new Error(`A lista barra endereços de que muitos sites dependem: ${broken.join(", ")}. Nada foi gravado: fique com a lista atual, ou tire o endereço de NEEDED se o bloqueio dele for mesmo desejado.`);
  return { domains, rules: TabHarborDnr.buildListRules(domains) };
}

// get: quem busca o endereço. A leitura do texto também pode falhar, com a conexão caindo no meio.
export async function download(get = fetch) {
  try {
    const response = await get(SOURCE, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(`respondeu ${response.status}`);
    return await response.text();
  } catch (error) { throw new Error(`Não consegui baixar ${SOURCE}: ${error.cause?.message || error.cause?.code || error.message}`); }
}

if (isMain(import.meta.url)) {
  if (process.argv.length > 2) throw new Error("Sem opções: a lista vem sempre da AdAway, a origem gravada é a dela, e a data é a do dia, no horário universal (UTC), em que este comando rodou.");
  const hosts = readHosts(await download());
  if (hosts.length < MIN_HOSTS) throw new Error(`Só ${hosts.length} endereços, e o mínimo é ${MIN_HOSTS}: a lista veio cortada? Nada foi gravado: rode de novo mais tarde.`);
  const { domains, rules } = build(hosts);
  writeFileSync(join(ROOT, "rules/blocklist.json"), `${JSON.stringify(rules)}\n`);
  writeFileSync(join(ROOT, "rules/filters.json"), `${JSON.stringify({ version: new Date().toISOString().slice(0, 10), source: SOURCE, license: LICENSE, count: domains.length }, null, 2)}\n`);
  console.log(`${hosts.length} endereços lidos, ${domains.length} domínios em ${rules.length} regras.`);
}
