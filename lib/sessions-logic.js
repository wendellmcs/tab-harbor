(function (root) {
  const MAX_SESSIONS = 20;

  function validUrl(value) {
    if (typeof value !== "string" || !value.trim()) return false;
    try {
      const url = new URL(value);
      return ["http:", "https:"].includes(url.protocol) && Boolean(url.href);
    } catch {
      return false;
    }
  }

  function sanitizeTab(raw) {
    if (!raw || typeof raw !== "object" || !validUrl(raw.url)) return null;
    return { url: raw.url };
  }

  function sanitizeSession(raw) {
    if (!raw || typeof raw !== "object" || !Array.isArray(raw.tabs)) return null;
    const tabs = raw.tabs.map(sanitizeTab).filter(Boolean);
    if (!tabs.length || typeof raw.id !== "string" || !raw.id || typeof raw.name !== "string" || !raw.name.trim()) return null;
    const createdAt = Number(raw.createdAt);
    return {
      id: raw.id,
      name: raw.name.trim(),
      createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
      tabs,
    };
  }

  function sanitizeSessions(raw) {
    const input = Array.isArray(raw) ? raw : [];
    const sessions = input.map(sanitizeSession).filter(Boolean).slice(0, MAX_SESSIONS);
    return { sessions, ignored: input.length - sessions.length };
  }

  root.TabHarborSessions = { MAX_SESSIONS, validUrl, sanitizeTab, sanitizeSession, sanitizeSessions };
})(globalThis);
