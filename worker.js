const TEXT_MODEL = "@cf/google/gemma-4-26b-a4b-it";
const IMAGE_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const MAX_PROMPT_LENGTH = 4000;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, POST, OPTIONS",
      "access-control-allow-headers": "Content-Type",
      "cache-control": "no-store"
    }
  });
}

function readText(result) {
  if (typeof result === "string") return result;
  return result?.response
    || result?.choices?.[0]?.message?.content
    || result?.output_text
    || result?.text
    || "";
}

function extractJson(text) {
  const raw = String(text || "").trim()
    .replace(/^\`\`\`(?:json)?\s*/i, "")
    .replace(/\s*\`\`\`$/, "");
  try { return JSON.parse(raw); } catch {}
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start >= 0 && end > start) return JSON.parse(raw.slice(start, end + 1));
  throw new Error("The text model did not return valid JSON.");
}

function cleanString(value, max = 220) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanDesign(value) {
  const d = value && typeof value === "object" ? value : {};
  const hex = (v, fallback) => /^#[0-9a-fA-F]{6}$/.test(v || "") ? v : fallback;
  const n = Number(d.scene);
  const layout = Number(d.layout);
  const size = Number(d.size);
  return {
    pre: cleanString(d.pre, 50),
    title: cleanString(d.title, 80),
    upl: cleanString(d.upl, 50),
    big: cleanString(d.big, 120),
    msg: cleanString(d.msg, 260),
    il: cleanString(d.il, 50),
    iv: cleanString(d.iv, 50),
    ir: cleanString(d.ir, 50),
    name: cleanString(d.name, 60),
    scene: Number.isInteger(n) && n >= 0 && n <= 8 ? n : 0,
    layout: layout === 1 ? 1 : 0,
    c1: hex(d.c1, "#9f1239"),
    c2: hex(d.c2, "#fff4c2"),
    c3: hex(d.c3, "#7f1d1d"),
    size: Number.isFinite(size) ? Math.min(115, Math.max(70, size)) : 100
  };
}

function applyKnownTheme(prompt, design) {
  const p = String(prompt || "").replace(/[\\s\\u200b-\\u200d\\ufeff]/g, "");
  // Lock well-known festival names so the model cannot silently substitute another festival.
  if (/(দুর্গাপূজা|দুর্গাপুজো|শারদীয়দুর্গোৎসব|মহালয়া)/.test(p)) {
    design.pre = "শুভ";
    design.title = "দুর্গাপূজা";
    design.upl = "উপলক্ষে";
    design.big = "সকলকে জানাই শুভেচ্ছা";
    design.msg = "মা দুর্গার আশীর্বাদে সবার জীবন ভরে উঠুক সুখ, শান্তি ও সমৃদ্ধিতে।";
    design.il = "";
    design.iv = "";
    design.ir = "";
    design.scene = 2;
    design.layout = 1;
    design.c1 = "#9f1239";
    design.c2 = "#fff4c2";
    design.c3 = "#7f1d1d";
    return "A richly detailed, elegant Bengali Durga Puja festival background in portrait format. Show a beautiful traditional Goddess Durga idol with ten arms and her lion, festive pandal decorations, warm golden lights, red and gold Bengali festive motifs, subtle dhak drums and autumn kash flowers. Make the Durga idol unmistakably the central subject. This is DURGA PUJA only: absolutely no Chhath Puja, no sun worship, no river arghya, no Eid, no Christmas. Keep generous clean negative space for separately rendered Bengali typography. No text, no letters, no logos, no watermark.";
  }
  return "";
}

async function makeDesign(env, prompt) {
  const instruction = [
    "You are an expert Bengali poster copywriter and layout planner.",
    "Return ONLY one valid JSON object. No markdown fences or explanation.",
    "Write all visible poster text in natural, correct Bengali script.",
    "Never invent dates, times, names, statistics, addresses, or factual claims. Leave unknown info fields empty.",
    "Keep title 2-4 words, big 4-6 words, msg at most 25 Bengali words.",
    "Choose scene from 0..8: 0 sunrise/river, 1 lamps/light, 2 autumn kash flowers, 3 Eid moon, 4 Christmas, 5 national flag, 6 birthday, 7 lotus/learning, 8 generic flowers.",
    "Choose layout 0 or 1. Colors c1/c2/c3 must be six-digit hex colors.",
    "Also include image_prompt in English: a polished portrait poster BACKGROUND only, no letters, no words, no logos, no watermark, with clear calm space for Bengali typography.",
    'Required JSON keys: pre,title,upl,big,msg,il,iv,ir,name,scene,layout,c1,c2,c3,size,image_prompt.'
  ].join(" ");
  const result = await env.AI.run(TEXT_MODEL, {
    messages: [
      { role: "system", content: instruction },
      { role: "user", content: prompt }
    ],
    max_tokens: 900,
    temperature: 0.45
  });
  const parsed = extractJson(readText(result));
  const design = cleanDesign(parsed);
  const imagePrompt = cleanString(parsed.image_prompt, 1800);
  if (!design.title && !design.big) {
    throw new Error("The text model returned an empty poster design.");
  }
  return { design, imagePrompt };
}

async function makeImage(env, prompt) {
  const result = await env.AI.run(IMAGE_MODEL, {
    prompt: prompt.slice(0, 2048),
    steps: 4
  });
  let bytes = result?.image || result?.data?.image || result?.output?.image || result;
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) {
    const view = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < view.length; i += chunkSize) {
      binary += String.fromCharCode(...view.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }
  if (typeof bytes === "string" && bytes.length > 100) {
    return bytes.startsWith("data:image/") && bytes.includes(",") ? bytes.slice(bytes.indexOf(",") + 1) : bytes;
  }
  throw new Error("The image model returned no usable image bytes.");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "access-control-allow-origin": "*",
          "access-control-allow-methods": "GET, POST, OPTIONS",
          "access-control-allow-headers": "Content-Type",
          "access-control-max-age": "86400"
        }
      });
    }

    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({
        ok: true,
        service: "poster-ai-api",
        textModel: TEXT_MODEL,
        imageModel: IMAGE_MODEL,
        aiBinding: Boolean(env.AI)
      });
    }

    if ((url.pathname === "/" && request.method === "POST") || url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      if (request.method !== "POST") {
        return json({ ok: false, error: "Use POST for AI requests." }, 405);
      }
      if (!env.AI) {
        return json({ ok: false, error: "Workers AI binding AI is not configured." }, 503);
      }

      let body;
      try { body = await request.json(); }
      catch { return json({ ok: false, error: "Request body must be valid JSON." }, 400); }

      const prompt = cleanString(body?.prompt, MAX_PROMPT_LENGTH);
      if (!prompt) return json({ ok: false, error: "A non-empty prompt is required." }, 400);

      try {
        const task = body?.task || "poster_design";
        if (task !== "poster_design") {
          const result = await env.AI.run(TEXT_MODEL, {
            messages: [
              { role: "system", content: "Follow the user's instructions exactly. If JSON is requested, return only valid JSON. Preserve facts, names, dates and numbers." },
              { role: "user", content: prompt }
            ],
            max_tokens: 900,
            temperature: 0.25
          });
          return json({ text: readText(result) });
        }

        const { design, imagePrompt } = await makeDesign(env, prompt);
        let imageBase64 = null;
        if (body?.image_required !== false) {
          const visualPrompt = imagePrompt || (
            "Create a beautiful portrait background for a Bengali public greeting poster. " +
            "Theme: " + prompt + ". No text, no letters, no logo, no watermark. " +
            "Leave uncluttered space for separately rendered typography."
          );
          imageBase64 = "data:image/jpeg;base64," + await makeImage(env, visualPrompt);
        }
        return json({
          text: JSON.stringify(design),
          imageBase64,
          model: { text: TEXT_MODEL, image: imageBase64 ? IMAGE_MODEL : null }
        });
      } catch (error) {
        return json({
          ok: false,
          error: "AI request failed.",
          detail: String(error?.message || error).slice(0, 500)
        }, 502);
      }
    }

    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Poster AI API is running. See /api/health.", {
      headers: { "content-type": "text/plain; charset=utf-8" }
    });
  }
};
