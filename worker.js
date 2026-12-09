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
  const value = result?.response ?? result?.choices?.[0]?.message?.content ??
    result?.output_text ?? result?.text ?? result;
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(x => typeof x === "string" ? x : x?.text || "").join("\n");
  return "";
}

function extractJson(value) {
  const raw = String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch {}
  for (let start = raw.indexOf("{"); start >= 0; start = raw.indexOf("{", start + 1)) {
    let depth = 0, quoted = false, escaped = false;
    for (let i = start; i < raw.length; i++) {
      const ch = raw[i];
      if (quoted) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') quoted = false;
      } else if (ch === '"') quoted = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        try {
          const parsed = JSON.parse(raw.slice(start, i + 1));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
        } catch {}
        break;
      }
    }
  }
  throw new Error("Text model did not return a valid JSON object.");
}

function cleanString(value, max = 220) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cleanDesign(value) {
  const d = value && typeof value === "object" ? value : {};
  const color = (v, fallback) => /^#[0-9a-f]{6}$/i.test(v || "") ? v : fallback;
  const n = Number(d.scene), layout = Number(d.layout), size = Number(d.size);
  return {
    pre: cleanString(d.pre, 50),
    title: cleanString(d.title, 80),
    upl: cleanString(d.upl, 50),
    big: cleanString(d.big, 120),
    msg: cleanString(d.msg, 220),
    il: cleanString(d.il, 50),
    iv: cleanString(d.iv, 50),
    ir: cleanString(d.ir, 50),
    name: cleanString(d.name, 60),
    scene: Number.isInteger(n) && n >= 0 && n <= 8 ? n : 0,
    layout: layout === 1 ? 1 : 0,
    c1: color(d.c1, "#9f1239"),
    c2: color(d.c2, "#fff4c2"),
    c3: color(d.c3, "#7f1d1d"),
    size: Number.isFinite(size) ? Math.min(110, Math.max(70, size)) : 95
  };
}

function makeSystemInstruction(prompt = "") {
  const blankMode = prompt.includes("BLANK_POSTER_LAYOUT_V1");
  if (blankMode) return [
    "You are an expert visual poster art director. The user requests a BLANK POSTER BACKGROUND, not a finished poster.",
    "Return exactly one valid JSON object. Keep all text fields pre,title,upl,big,msg,il,iv,ir,name empty. Never generate lettering, words, numbers, logos, watermarks, labels or fake text inside the image.",
    "Create image_prompt for ONE beautiful, realistic, topic-specific vertical editorial photograph/illustration ONLY. This is a subject asset, not a poster or layout. Show the main subject clearly, large, centered, with some breathing room around it, composed to crop into a narrow vertical image column. Use a visually rich, relevant environment and polished professional lighting.",
    "Absolutely no text, letters, typography, numbers, logos, borders, split panels, blank areas, poster layout, footer, watermark, graphic design panels or frames. The website itself will create the blank writing panel and footer and place this subject image in a separate right-side image window.",
    "The writing panel must contain absolutely no subject, photo, ornament, flower, lamp, texture, pattern, decorative object or visual clutter. Keep the footer empty and legible. Keep the right-side subject fully within its region and do not overlap the writing panel or footer.",
    "Choose a new visual concept, palette, lighting and environment appropriate to the actual subject on every request. Do not reuse generic orange gradients. Use polished professional graphic-design composition, rich visual hierarchy, clean negative space and refined edge framing only around the outside perimeter.",
    "image_prompt must describe the whole blank background composition and explicitly forbid any text or typography. Do not include any actual words in the image.",
    "Required keys: pre,title,upl,big,msg,il,iv,ir,name,scene,layout,c1,c2,c3,size,image_prompt."
  ].join(" ");
  return [
    "You are a professional Bengali poster art director and copywriter.",
    "Return exactly one valid JSON object, no markdown or commentary.",
    "Write natural, correct Bengali. Preserve user-provided names, dates, places, claims and exact wording when supplied.",
    "Never invent dates, times, names, addresses, phone numbers, statistics, organizations or factual claims. Leave unknown information fields empty.",
    "Use concise text: pre 0-2 words, title 1-4 words, upl 0-2 words, big 3-7 words, msg at most 18 Bengali words. Do not repeat the same greeting in multiple fields.",
    "Choose scene 0..8 only as a fallback; choose colors c1/c2/c3 as six-digit hex.",
    "The image_prompt is for a separate image model. Describe ONE beautiful, realistic, topic-specific editorial photograph/illustration that fills the whole image frame. Show the actual subject clearly and prominently. No layout instructions, no split panels, no empty text area, no typography, no letters, no logos, no watermark. The website will crop this full image into the image column separately.",
    "Avoid generic orange gradients, empty color blocks, generic flowers or unrelated scenery. For Durga Puja depict a recognizable Durga idol/pandal and appropriate festive details; for education depict relevant books/classroom; for civic subjects depict the actual relevant civic scene; always follow the actual prompt.",
    "Required keys: pre,title,upl,big,msg,il,iv,ir,name,scene,layout,c1,c2,c3,size,image_prompt."
  ].join(" ");
}

async function makeDesign(env, prompt) {
  const system = makeSystemInstruction(prompt);
  const result = await env.AI.run(TEXT_MODEL, {
    messages: [
      { role: "system", content: system },
      { role: "user", content: prompt }
    ],
    max_tokens: 900,
    temperature: 0.15,
    chat_template_kwargs: { enable_thinking: false },
    response_format: { type: "json_object" }
  });
  let parsed;
  try {
    parsed = extractJson(readText(result));
  } catch {
    const retry = await env.AI.run(TEXT_MODEL, {
      messages: [
        { role: "system", content: system + " Output must begin with { and end with }. Include all required keys." },
        { role: "user", content: prompt + "\nReturn a complete valid JSON object only." }
      ],
      max_tokens: 1100,
      temperature: 0.05,
      chat_template_kwargs: { enable_thinking: false },
      response_format: { type: "json_object" }
    });
    parsed = extractJson(readText(retry));
  }
  const design = cleanDesign(parsed);
  const imagePrompt = cleanString(parsed.image_prompt, 1800);
  if (!prompt.includes("BLANK_POSTER_LAYOUT_V1") && !design.title && !design.big) throw new Error("Text model returned an empty poster design.");
  if (!imagePrompt) throw new Error("Text model did not provide a subject-specific image prompt.");
  return { design, imagePrompt };
}

async function makeImage(env, prompt) {
  const result = await env.AI.run(IMAGE_MODEL, { prompt: prompt.slice(0, 2048), steps: 4 });
  const encoded = result?.image ?? result?.result?.image ?? result?.data?.image;
  if (typeof encoded !== "string" || encoded.length < 1000) {
    throw new Error("Image model returned no valid base64 image. The poster was not marked as successful.");
  }
  // FLUX.1 schnell returns a base64-encoded JPEG according to Cloudflare's model contract.
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    throw new Error("Image model returned malformed image data.");
  }
  return encoded;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-methods": "GET, POST, OPTIONS",
        "access-control-allow-headers": "Content-Type",
        "access-control-max-age": "86400"
      }});
    }
    if (url.pathname === "/api/health" && request.method === "GET") {
      return json({ ok: true, service: "poster-ai-api", textModel: TEXT_MODEL, imageModel: IMAGE_MODEL, aiBinding: Boolean(env.AI), imageOutput: "base64-jpeg" });
    }
    if (url.pathname === "/" || url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      if (request.method !== "POST") return json({ ok: false, error: "Use POST for AI requests." }, 405);
      if (!env.AI) return json({ ok: false, error: "Workers AI binding AI is not configured." }, 503);
      let body;
      try { body = await request.json(); } catch { return json({ ok: false, error: "Request body must be valid JSON." }, 400); }
      const prompt = cleanString(body?.prompt, MAX_PROMPT_LENGTH);
      if (!prompt) return json({ ok: false, error: "A non-empty prompt is required." }, 400);
      try {
        const task = body?.task || "poster_design";
        if (task !== "poster_design") {
          const result = await env.AI.run(TEXT_MODEL, {
            messages: [
              { role: "system", content: "Follow the user's instructions exactly. Preserve facts, names, dates and numbers. Return only the requested content." },
              { role: "user", content: prompt }
            ],
            max_tokens: 900,
            temperature: 0.2,
            chat_template_kwargs: { enable_thinking: false }
          });
          return json({ ok: true, text: readText(result) });
        }
        const { design, imagePrompt } = await makeDesign(env, prompt);
        let imageBase64 = null;
        if (body?.image_required !== false) imageBase64 = await makeImage(env, imagePrompt);
        return json({
          ok: true,
          text: JSON.stringify(design),
          imageBase64,
          imageMime: imageBase64 ? "image/jpeg" : null,
          imagePrompt,
          model: { text: TEXT_MODEL, image: imageBase64 ? IMAGE_MODEL : null }
        });
      } catch (error) {
        return json({ ok: false, error: "AI poster generation failed. No incomplete poster was returned.", detail: String(error?.message || error).slice(0, 500) }, 502);
      }
    }
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Poster AI API is running. See /api/health.", { headers: { "content-type": "text/plain; charset=utf-8" } });
  }
};
