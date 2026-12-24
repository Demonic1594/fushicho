typeof fushicho === "object" && fushicho.plugins.register({
  id: "unbound-sensitive-paste-guard",
  name: "Sensitive paste guard",
  description: "Stops passwords, keys and tokens before you send them.",
  version: "1.0.1",
  authors: ["Fushicho"],
  origin: { client: "unbound", plugin: "Sensitive Paste Guard", by: ["adrian"], differs: "To send it all the same, send the same text again." },
  start(api) {
    const d = api.discord;
    const HIDDEN = "[redacted]";
    const AGAIN = 60000;
    // [what it is, how it looks]; the last one keeps the name in front of the secret.
    const KINDS = [
      ["a private key", /-----BEGIN (?:[A-Z]+ ){0,3}PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z]+ ){0,3}PRIVATE KEY-----|$)/g],
      ["a Discord token", /(?<![\w-])[MNO][\w-]{23,28}\.[\w-]{6}\.[\w-]{27,45}(?![\w-])/g],
      ["a GitHub token", /(?<!\w)(?:gh[opsur]_[A-Za-z0-9]{36,}|github_pat_\w{50,})/g],
      ["an AWS key", /(?<!\w)A(?:KIA|SIA)[0-9A-Z]{16}(?!\w)/g],
      ["a Slack token", /(?<![\w-])xox[abeoprs]-[\w-]{10,}/g],
      ["a Stripe key", /(?<!\w)[rs]k_live_[A-Za-z0-9]{20,}/g],
      ["a Google key", /(?<![\w-])AIza[\w-]{35}(?![\w-])/g],
      ["an AI service's key", /(?<![\w-])sk-[\w-]{32,}/g],
      ["a login token (JWT)", /(?<![\w-])eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/g],
      ["a password", /(?<!\w)((?:password|passwd|pwd|passphrase|secret|api[_-]?key|(?:access|auth)[_-]?token)["']?\s?[:=]\s?)[^\s\[]\S{5,}/gi],
    ];
    let refused = { text: "", at: 0 };
    d.onSend((message) => {
      const found = [];
      let clean = message.content;
      KINDS.forEach((kind) => {
        clean = clean.replace(kind[1], (all, before) => {
          if (found.indexOf(kind[0]) === -1) found.push(kind[0]);
          return (typeof before === "string" ? before : "") + HIDDEN;
        });
      });
      if (!found.length) return undefined;
      const original = message.content;
      if (refused.text === original && Date.now() - refused.at < AGAIN) {
        refused = { text: "", at: 0 };
        return undefined;
      }
      return d.confirm({
        title: "There is a secret in this message", confirm: "Send without it", cancel: "Go back",
        body: "It looks like " + found.join(", ") + ".\n\nIf you go back and send the same text again, it goes out as it is.",
      }).then((yes) => {
        if (!yes) {
          refused = { text: original, at: Date.now() };
          return false;
        }
        message.content = clean;
        return undefined;
      });
    });
  },
});
