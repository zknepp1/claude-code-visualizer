// The one place that talks to the Claude API: it asks Claude for a personality's next report.
// Uses the official SDK (@anthropic-ai/sdk), loaded only when the voice first speaks, so the rest of the
// visualizer works without it (a copy of the extension that has no node_modules just has no voice).
'use strict';

const MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2'];
// Haiku by default: a report goes out every few seconds while Claude works, and Haiku is quick and costs little.
const DEFAULT_MODEL = 'claude-haiku-5-5';
// If a model declines for policy reasons, the API can retry on its default fallback model in the same call.
// Haiku 5.5 has no server-side fallback, so the parameter is left out for it (a declined report is just not said).
const NO_FALLBACK = ['claude-haiku-5-5'];
const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };

// Why the voice can't speak. kind: needs-install (no SDK) · needs-key (no credentials, or they were refused) ·
// busy (rate limited) · offline (couldn't connect) · error (anything else the API said).
class VoiceError extends Error {
  constructor(kind, message) { super(message); this.name = 'VoiceError'; this.kind = kind; }
}

function loadSdk() { return require('@anthropic-ai/sdk'); }
function short(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// getKey: async () => an API key the user stored with "Set API Key", or '' to use what the SDK finds by itself
// (ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN, or an `ant auth login` profile).
// The SDK takes ANTHROPIC_API_KEY before a sign-in, so an old key left in the environment hides a working sign-in:
// when that key is refused, the request is sent once more with the sign-in, which is then kept.
// Returns ask({ system, user, model }) -> the report's text ('' if Claude declined to write one).
function makeAsk(getKey, load = loadSdk) {
  let client = null, clientKey = null, skipEnvKey = false;
  return async function ask({ system, user, model }) {
    let Anthropic;
    try { Anthropic = load(); }
    catch { throw new VoiceError('needs-install', 'the Claude SDK is not installed (run "npm install" in the extension folder, or "npm run deploy")'); }
    const key = String((await getKey()) || '');
    try {
      // (apiKey: null = don't read ANTHROPIC_API_KEY; the SDK then looks for a sign-in)
      if (!client || key !== clientKey) { client = key ? new Anthropic({ apiKey: key }) : skipEnvKey ? new Anthropic({ apiKey: null }) : new Anthropic(); clientKey = key; }
      const id = MODELS.includes(model) ? model : DEFAULT_MODEL;
      const send = c => c.beta.messages.create({
        model: id,
        max_tokens: 4096,                              // thinking is always on: this covers it and a one-line report
        output_config: { effort: 'low' },              // a retelling, not a proof
        ...(NO_FALLBACK.includes(id) ? {} : FALLBACK),
        system,
        messages: [{ role: 'user', content: user }],
      }, { timeout: 45000, maxRetries: 1 });
      let msg;
      try { msg = await send(client); }
      catch (e) {
        if (!(e instanceof Anthropic.AuthenticationError) || key || skipEnvKey || !process.env.ANTHROPIC_API_KEY) throw e;
        const signedIn = new Anthropic({ apiKey: null });
        try { msg = await send(signedIn); }
        catch { throw e; }                             // no sign-in either (or it failed too): report the refused key
        client = signedIn; skipEnvKey = true;
      }
      if (msg.stop_reason === 'refusal') return '';
      return msg.content.filter(b => b.type === 'text').map(b => b.text).join(' ');
    } catch (e) {
      if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError)
        throw new VoiceError('needs-key', 'the Claude API did not accept the sign-in');
      if (e instanceof Anthropic.RateLimitError) throw new VoiceError('busy', 'rate limited');
      if (e instanceof Anthropic.APIConnectionError) throw new VoiceError('offline', "couldn't reach the Claude API");
      if (e instanceof Anthropic.APIError) throw new VoiceError('error', short((e.status ? e.status + ' ' : '') + e.message, 140));
      // raised before anything is sent, e.g. no API key and no sign-in to be found
      if (e instanceof Anthropic.AnthropicError) throw new VoiceError('needs-key', 'no Claude API key or sign-in was found');
      throw e;
    }
  };
}

module.exports = { MODELS, DEFAULT_MODEL, VoiceError, makeAsk };
