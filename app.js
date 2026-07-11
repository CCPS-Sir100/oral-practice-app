const TOTAL_SECONDS = 150;
const WARNING_SECONDS = 30;
const STORAGE = {
  weak: "oral-practice-weak-ids",
  history: "oral-practice-history",
  apiKey: "oral-practice-openai-key",
  model: "oral-practice-model"
};

const state = {
  questions: [],
  current: null,
  weakIds: new Set(JSON.parse(localStorage.getItem(STORAGE.weak) || "[]")),
  recognition: null,
  timerId: null,
  remaining: TOTAL_SECONDS,
  warned: false,
  wheelAngle: 0,
  wheelDrag: {
    active: false,
    startPointerAngle: 0,
    startWheelAngle: 0
  }
};

const $ = (id) => document.getElementById(id);
const els = {
  questionNumber: $("questionNumber"),
  modeLabel: $("modeLabel"),
  questionTitle: $("questionTitle"),
  attitudeBox: $("attitudeBox"),
  outlineBox: $("outlineBox"),
  wheelPanel: $("wheelPanel"),
  wheelCanvas: $("wheelCanvas"),
  timerText: $("timerText"),
  timerProgress: $("timerProgress"),
  recordingState: $("recordingState"),
  transcriptBox: $("transcriptBox"),
  recordButton: $("recordButton"),
  stopButton: $("stopButton"),
  scoreButton: $("scoreButton"),
  resultPanel: $("resultPanel"),
  scoreNumber: $("scoreNumber"),
  scoreTitle: $("scoreTitle"),
  scoreSummary: $("scoreSummary"),
  scoreDetails: $("scoreDetails"),
  settingsDialog: $("settingsDialog"),
  sampleDialog: $("sampleDialog"),
  sampleQuestion: $("sampleQuestion"),
  sampleAnswer: $("sampleAnswer"),
  readingView: $("readingView"),
  readingQuestion: $("readingQuestion"),
  readingAnswer: $("readingAnswer"),
  readingTone: $("readingTone"),
  readingPyramid: $("readingPyramid"),
  readingWeakButton: $("readingWeakButton"),
  apiKeyInput: $("apiKeyInput"),
  modelInput: $("modelInput")
};

init();

async function init() {
  bindEvents();
  registerServiceWorker();
  els.apiKeyInput.value = localStorage.getItem(STORAGE.apiKey) || "";
  els.modelInput.value = localStorage.getItem(STORAGE.model) || "gpt-4.1-mini";
  state.questions = await loadQuestions();
  selectQuestion(randomFrom(state.questions), "隨機練習");
  drawWheel();
}

function bindEvents() {
  $("randomButton").addEventListener("click", () => selectQuestion(randomFrom(state.questions), "隨機練習"));
  $("wheelButton").addEventListener("click", () => {
    els.wheelPanel.classList.toggle("hidden");
    drawWheel();
  });
  $("spinButton").addEventListener("click", confirmWheelSelection);
  els.wheelCanvas.addEventListener("pointerdown", startWheelDrag);
  window.addEventListener("pointermove", moveWheelDrag);
  window.addEventListener("pointerup", endWheelDrag);
  window.addEventListener("pointercancel", endWheelDrag);
  $("weakButton").addEventListener("click", practiceWeak);
  els.recordButton.addEventListener("click", startPractice);
  els.stopButton.addEventListener("click", stopPractice);
  els.scoreButton.addEventListener("click", scoreCurrentAnswer);
  $("sampleButton").addEventListener("click", showSampleAnswer);
  $("readAnswerButton").addEventListener("click", showReadingView);
  els.readingWeakButton.addEventListener("click", toggleReadingWeak);
  $("homeButton").addEventListener("click", showHomeView);
  $("settingsButton").addEventListener("click", () => els.settingsDialog.showModal());
  $("saveSettingsButton").addEventListener("click", () => {
    localStorage.setItem(STORAGE.apiKey, els.apiKeyInput.value.trim());
    localStorage.setItem(STORAGE.model, els.modelInput.value.trim() || "gpt-4.1-mini");
  });
  $("clearKeyButton").addEventListener("click", () => {
    els.apiKeyInput.value = "";
    localStorage.removeItem(STORAGE.apiKey);
  });
}

async function loadQuestions() {
  let markdown = window.QUESTION_BANK_MD || "";
  if (!markdown) {
    const response = await fetch("./question-bank.md", { cache: "no-store" });
    markdown = await response.text();
  }
  const rows = markdown
    .split(/\r?\n/)
    .filter((line) => /^\|\s*\d+/.test(line))
    .map(parseTableRow)
    .filter(Boolean);

  return rows.map((row) => ({
    id: row[0].trim(),
    title: clean(row[1]),
    owner: clean(row[2]),
    sample: clean(row.slice(3).join("|"))
  }));
}

function parseTableRow(line) {
  const cells = [];
  let current = "";
  let escaped = false;
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  for (const char of trimmed) {
    if (char === "\\" && !escaped) {
      escaped = true;
      current += char;
      continue;
    }
    if (char === "|" && !escaped) {
      cells.push(current);
      current = "";
      continue;
    }
    escaped = false;
    current += char;
  }
  cells.push(current);
  return cells.length >= 4 ? cells : null;
}

function clean(text) {
  return text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/\*\*/g, "")
    .replace(/\\\|/g, "|")
    .replace(/\s+/g, " ")
    .trim();
}

function selectQuestion(question, mode) {
  if (!question) return;
  stopPractice();
  state.current = question;
  els.questionNumber.textContent = question.id;
  els.modeLabel.textContent = `${mode} · 第 ${question.id} 題`;
  els.questionTitle.textContent = question.title;
  els.transcriptBox.value = "";
  els.resultPanel.classList.add("hidden");
  renderOutline(question);
  resetTimer();
}

function renderOutline(question) {
  const sample = question.sample;
  const attitude = getAttitudeHint(question.title, sample);
  els.attitudeBox.textContent = attitude;
  els.attitudeBox.classList.toggle("hidden", !attitude);
  const points = extractOutline(sample, question.title);
  els.outlineBox.innerHTML = points
    .map((point, index) => `<div class="outline-item"><b>${index + 1}</b><span>${escapeHtml(point)}</span></div>`)
    .join("");
}

function extractOutline(sample, title) {
  const pyramid = buildPyramidOutline(title, sample);
  return [pyramid.answer, pyramid.supports, pyramid.action];
}

function inferTheme(title, sample) {
  return buildPyramidOutline(title, sample);
}

function buildPyramidOutline(title, sample) {
  const text = `${title} ${sample}`;
  const role = getDirectorRole(title);
  const audience = getAudience(title);

  if (/新聞發言人|媒體|投訴|重大|受傷|過世|不幸|霸凌|體罰|道歉/.test(text)) {
    return {
      answer: `${role}先同理負責`,
      supports: "關懷、處置、通報",
      action: "追蹤改善並說明"
    };
  }
  if (/家長|代表大會|說明/.test(text)) {
    return {
      answer: `向${audience}清楚說明`,
      supports: "目的、作法、配合",
      action: "家校合作支持學生"
    };
  }
  if (/朝會|宣導|安全|健康|性別|電子菸|交通/.test(text)) {
    return {
      answer: "先點出核心風險",
      supports: "規範、方法、求助",
      action: "一句提醒帶走"
    };
  }
  if (/致詞|開幕|大會|活動/.test(text)) {
    return {
      answer: `${role}先感謝肯定`,
      supports: "意義、亮點、期待",
      action: "祝福並凝聚共識"
    };
  }
  return {
    answer: `${role}先表明方向`,
    supports: "學生、教師、行政",
    action: "整合資源落實"
  };
}

function getDirectorRole(title) {
  const match = title.match(/您是([^，,。 ]*主任|新聞發言人)/);
  return match ? match[1] : "主任";
}

function getAudience(title) {
  if (/家長/.test(title)) return "家長";
  if (/教師|導師/.test(title)) return "教師";
  if (/師生|學生|朝會/.test(title)) return "師生";
  if (/志工/.test(title)) return "志工";
  if (/媒體/.test(title)) return "媒體";
  return "對象";
}

function getAttitudeHint(title, sample) {
  const text = `${title} ${sample}`;
  if (/新聞發言人|媒體|投訴/.test(text)) return "態度：沉穩、同理、透明、不推諉";
  if (/道歉|受傷|過世|不幸|體罰|霸凌|重大/.test(text)) return "態度：先關懷致歉，再說處置";
  return "";
}

function showSampleAnswer() {
  if (!state.current) return;
  els.sampleQuestion.textContent = `第 ${state.current.id} 題：${state.current.title}`;
  els.sampleAnswer.innerHTML = escapeHtml(state.current.sample).replace(/。/g, "。<br><br>");
  els.sampleDialog.showModal();
}

function showReadingView() {
  if (!state.current) return;
  stopPractice();
  const theme = inferTheme(state.current.title, state.current.sample);
  els.readingQuestion.textContent = `第 ${state.current.id} 題：${state.current.title}`;
  els.readingAnswer.innerHTML = formatLongText(state.current.sample);
  els.readingTone.innerHTML = renderAdviceList(getToneAdvice(state.current.title, state.current.sample));
  els.readingPyramid.innerHTML = renderAdviceList([
    `結論先行：${theme.answer}`,
    `分類支撐：${theme.supports}`,
    `行動收束：${theme.action}`
  ]);
  updateReadingWeakButton();
  document.querySelectorAll(".home-view").forEach((element) => element.classList.add("hidden"));
  els.readingView.classList.remove("hidden");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function toggleReadingWeak() {
  if (!state.current) return;
  if (state.weakIds.has(state.current.id)) {
    state.weakIds.delete(state.current.id);
  } else {
    state.weakIds.add(state.current.id);
  }
  persistWeakIds();
  updateReadingWeakButton();
}

function updateReadingWeakButton() {
  if (!state.current) return;
  const isWeak = state.weakIds.has(state.current.id);
  els.readingWeakButton.textContent = isWeak ? "移出弱題" : "加入弱題";
  els.readingWeakButton.classList.toggle("mint", !isWeak);
  els.readingWeakButton.classList.toggle("violet", isWeak);
}

function showHomeView() {
  els.readingView.classList.add("hidden");
  document.querySelectorAll(".home-view").forEach((element) => {
    if (element.id === "wheelPanel" || element.id === "resultPanel") return;
    element.classList.remove("hidden");
  });
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function getToneAdvice(title, sample) {
  const text = `${title} ${sample}`;
  if (/新聞發言人|媒體|投訴/.test(text)) {
    return ["先表達關懷與歉意", "語速放慢、用詞精準", "說已做的事，不急著辯解"];
  }
  if (/道歉|受傷|過世|不幸|體罰|霸凌|重大/.test(text)) {
    return ["先同理受影響者", "態度沉穩、避免推責", "承諾後續支持與改善"];
  }
  if (/致詞|開幕|大會|活動/.test(text)) {
    return ["語氣溫暖有精神", "先感謝再說活動價值", "結尾給祝福與期待"];
  }
  return ["穩定、自信、清楚", "一句話一重點", "結尾收斂到行動"];
}

function renderAdviceList(items) {
  return items.map((item) => `<div class="advice-item">${escapeHtml(item)}</div>`).join("");
}

function formatLongText(text) {
  return escapeHtml(text).replace(/。/g, "。<br><br>");
}

function randomFrom(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function practiceWeak() {
  const weak = state.questions.filter((question) => state.weakIds.has(question.id));
  if (weak.length === 0) {
    alert("目前沒有弱題。低於 70 分會自動加入弱題。");
    return;
  }
  selectQuestion(randomFrom(weak), "弱題加強");
}

function startPractice() {
  resetTimer();
  els.transcriptBox.value = "";
  els.recordButton.disabled = true;
  els.stopButton.disabled = false;
  els.recordingState.textContent = "辨識中";
  startTimer();
  startRecognition();
}

function stopPractice() {
  if (state.timerId) clearInterval(state.timerId);
  state.timerId = null;
  if (state.recognition) {
    try {
      state.recognition.stop();
    } catch {}
  }
  els.recordButton.disabled = false;
  els.stopButton.disabled = true;
  if (state.remaining > 0) els.recordingState.textContent = "已停止";
}

function resetTimer() {
  state.remaining = TOTAL_SECONDS;
  state.warned = false;
  updateTimer();
  els.recordButton.disabled = false;
  els.stopButton.disabled = true;
  els.recordingState.textContent = "尚未開始";
}

function startTimer() {
  updateTimer();
  state.timerId = setInterval(() => {
    state.remaining -= 1;
    if (state.remaining === WARNING_SECONDS && !state.warned) {
      state.warned = true;
      beep();
      els.recordingState.textContent = "剩 30 秒";
    }
    if (state.remaining <= 0) {
      state.remaining = 0;
      updateTimer();
      beep(880, 0.35);
      stopPractice();
      els.recordingState.textContent = "時間到";
      return;
    }
    updateTimer();
  }, 1000);
}

function updateTimer() {
  const minutes = String(Math.floor(state.remaining / 60)).padStart(2, "0");
  const seconds = String(state.remaining % 60).padStart(2, "0");
  els.timerText.textContent = `${minutes}:${seconds}`;
  const offset = 327 * (1 - state.remaining / TOTAL_SECONDS);
  els.timerProgress.style.strokeDashoffset = offset;
}

function startRecognition() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    els.recordingState.textContent = "此瀏覽器不支援語音辨識";
    alert("這個瀏覽器不支援語音辨識。可改用 Chrome 或 Safari，或直接手動輸入答案文字。");
    return;
  }
  const recognition = new Recognition();
  recognition.lang = "zh-TW";
  recognition.continuous = true;
  recognition.interimResults = true;
  let finalText = "";

  recognition.onresult = (event) => {
    let interim = "";
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      const transcript = event.results[index][0].transcript;
      if (event.results[index].isFinal) finalText += transcript;
      else interim += transcript;
    }
    els.transcriptBox.value = `${finalText}${interim}`;
  };
  recognition.onerror = () => {
    els.recordingState.textContent = "辨識中斷，可手動輸入";
  };
  recognition.onend = () => {
    if (state.timerId && state.remaining > 0) {
      try {
        recognition.start();
      } catch {}
    }
  };

  state.recognition = recognition;
  recognition.start();
}

async function scoreCurrentAnswer() {
  if (!state.current) return;
  const transcript = els.transcriptBox.value.trim();
  if (transcript.length < 10) {
    alert("請先錄音或輸入較完整的回答內容，再進行評分。");
    return;
  }
  els.scoreButton.disabled = true;
  els.scoreButton.textContent = "評分中...";
  try {
    const apiKey = localStorage.getItem(STORAGE.apiKey);
    const result = apiKey ? await scoreWithOpenAI(apiKey, transcript) : scoreLocally(transcript);
    applyScore(result);
  } catch (error) {
    applyScore({
      score: 0,
      title: "AI 評分未完成",
      summary: "請確認 API Key、網路連線，或先使用本機評分規則。",
      details: [String(error.message || error)]
    });
  } finally {
    els.scoreButton.disabled = false;
    els.scoreButton.textContent = "AI 評分";
  }
}

async function scoreWithOpenAI(apiKey, transcript) {
  const prompt = {
    question: state.current.title,
    referenceAnswer: state.current.sample,
    userAnswer: transcript,
    rubric: [
      "切題與情境掌握 25 分",
      "金字塔結構與重點層次 20 分",
      "教育專業、政策或校務觀點 20 分",
      "具體作法與可執行性 20 分",
      "口語表達溫度、收束與時間感 15 分"
    ],
    instruction: "請以繁體中文評分。擬答只是參考，不要求逐字相同；若回答有更好的觀點也可給高分。只回傳 JSON：score, title, summary, details。details 是 3 到 5 個短句。"
  };
  const body = {
    model: localStorage.getItem(STORAGE.model) || "gpt-4.1-mini",
    input: [{ role: "user", content: JSON.stringify(prompt) }]
  };
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify(body)
  });
  if (!response.ok) return scoreWithChatCompletions(apiKey, prompt, response.status);
  const data = await response.json();
  const text = data.output_text || data.output?.flatMap((item) => item.content || []).map((item) => item.text).join("") || "{}";
  return parseAiJson(text);
}

async function scoreWithChatCompletions(apiKey, prompt, previousStatus) {
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: localStorage.getItem(STORAGE.model) || "gpt-4.1-mini",
      messages: [{ role: "user", content: JSON.stringify(prompt) }],
      response_format: { type: "json_object" }
    })
  });
  if (!response.ok) throw new Error(`OpenAI API 回應 ${previousStatus}/${response.status}`);
  const data = await response.json();
  return parseAiJson(data.choices?.[0]?.message?.content || "{}");
}

function parseAiJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (match) return JSON.parse(match[0]);
    throw new Error("AI 回傳格式無法解析");
  }
}

function scoreLocally(transcript) {
  const answerTerms = keywords(state.current.sample);
  const userTerms = new Set(keywords(transcript));
  const matched = answerTerms.filter((term) => userTerms.has(term));
  const coverage = answerTerms.length ? matched.length / Math.min(answerTerms.length, 28) : 0;
  const lengthScore = Math.min(transcript.length / 520, 1);
  const structureScore = /(第一|第二|第三|首先|接著|最後|一、|二、|三、)/.test(transcript) ? 1 : 0.45;
  const score = Math.round(35 + coverage * 30 + lengthScore * 20 + structureScore * 15);
  return {
    score: Math.max(40, Math.min(95, score)),
    title: "本機規則評分",
    summary: "已依切題關鍵詞、回答長度與結構層次先給練習分數。填入 OpenAI API Key 後可取得更完整的 AI 評語。",
    details: [
      `命中參考重點 ${matched.length} 個：${matched.slice(0, 8).join("、") || "較少"}`,
      structureScore === 1 ? "回答有明顯層次，利於口試委員理解。" : "建議加入第一、第二、第三或首先、最後等層次標記。",
      lengthScore > 0.7 ? "篇幅接近 2 分半鐘口答需求。" : "內容可再補上具體做法、合作對象與收束祝福。"
    ]
  };
}

function keywords(text) {
  const tokens = text.match(/[\u4e00-\u9fa5]{2,6}/g) || [];
  const stop = new Set(["大家", "主任", "學校", "我們", "各位", "今天", "最後", "希望", "透過", "謝謝", "以及"]);
  return [...new Set(tokens.filter((token) => !stop.has(token) && token.length >= 2))].slice(0, 40);
}

function applyScore(result) {
  const score = Number(result.score) || 0;
  els.resultPanel.classList.remove("hidden");
  els.scoreNumber.textContent = score;
  els.scoreTitle.textContent = result.title || (score >= 70 ? "通過" : "列入弱題");
  els.scoreSummary.textContent = result.summary || "";
  els.scoreDetails.innerHTML = (result.details || [])
    .map((detail) => `<div class="detail-row">${escapeHtml(detail)}</div>`)
    .join("");

  if (score < 70) state.weakIds.add(state.current.id);
  else state.weakIds.delete(state.current.id);
  persistWeakIds();
}

function persistWeakIds() {
  localStorage.setItem(STORAGE.weak, JSON.stringify([...state.weakIds]));
}

function drawWheel(highlightIndex = getWheelSelectionIndex()) {
  const canvas = els.wheelCanvas;
  const ctx = canvas.getContext("2d");
  const list = state.questions.slice(0, 40);
  if (!list.length) return;
  const radius = canvas.width / 2;
  const colors = ["#ff6b35", "#ffd166", "#06d6a0", "#20a4f3", "#845ec2", "#ef476f"];
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  list.forEach((question, index) => {
    const start = state.wheelAngle + (index / list.length) * Math.PI * 2;
    const end = state.wheelAngle + ((index + 1) / list.length) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(radius, radius);
    ctx.arc(radius, radius, radius - 6, start, end);
    ctx.fillStyle = index === highlightIndex ? "#17202a" : colors[index % colors.length];
    ctx.fill();
    ctx.save();
    ctx.translate(radius, radius);
    ctx.rotate((start + end) / 2);
    ctx.fillStyle = "white";
    ctx.font = "bold 14px system-ui";
    ctx.fillText(question.id, radius - 48, 5);
    ctx.restore();
  });
  ctx.beginPath();
  ctx.moveTo(radius, 6);
  ctx.lineTo(radius - 12, 34);
  ctx.lineTo(radius + 12, 34);
  ctx.fillStyle = "#17202a";
  ctx.fill();
}

function startWheelDrag(event) {
  event.preventDefault();
  els.wheelCanvas.setPointerCapture?.(event.pointerId);
  state.wheelDrag.active = true;
  state.wheelDrag.startPointerAngle = pointerAngle(event);
  state.wheelDrag.startWheelAngle = state.wheelAngle;
}

function moveWheelDrag(event) {
  if (!state.wheelDrag.active) return;
  event.preventDefault();
  const delta = pointerAngle(event) - state.wheelDrag.startPointerAngle;
  state.wheelAngle = state.wheelDrag.startWheelAngle + delta;
  drawWheel();
}

function endWheelDrag() {
  if (!state.wheelDrag.active) return;
  state.wheelDrag.active = false;
  snapWheelToSelection();
}

function pointerAngle(event) {
  const rect = els.wheelCanvas.getBoundingClientRect();
  const centerX = rect.left + rect.width / 2;
  const centerY = rect.top + rect.height / 2;
  return Math.atan2(event.clientY - centerY, event.clientX - centerX);
}

function getWheelSelectionIndex() {
  const list = state.questions.slice(0, 40);
  if (!list.length) return -1;
  const segment = (Math.PI * 2) / list.length;
  const pointerAtTop = Math.PI * 1.5;
  const normalized = normalizeAngle(pointerAtTop - state.wheelAngle);
  return Math.floor(normalized / segment) % list.length;
}

function snapWheelToSelection() {
  const list = state.questions.slice(0, 40);
  if (!list.length) return;
  const index = getWheelSelectionIndex();
  const segment = (Math.PI * 2) / list.length;
  state.wheelAngle = Math.PI * 1.5 - index * segment - segment / 2;
  drawWheel(index);
}

function confirmWheelSelection() {
  const list = state.questions.slice(0, 40);
  const index = getWheelSelectionIndex();
  if (index < 0 || !list[index]) return;
  selectQuestion(list[index], "轉盤選題");
  els.wheelPanel.classList.add("hidden");
}

function normalizeAngle(angle) {
  const fullCircle = Math.PI * 2;
  return ((angle % fullCircle) + fullCircle) % fullCircle;
}

function beep(frequency = 660, duration = 0.22) {
  const AudioContext = window.AudioContext || window.webkitAudioContext;
  if (!AudioContext) return;
  const audio = new AudioContext();
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  oscillator.frequency.value = frequency;
  oscillator.connect(gain);
  gain.connect(audio.destination);
  gain.gain.setValueAtTime(0.001, audio.currentTime);
  gain.gain.exponentialRampToValueAtTime(0.22, audio.currentTime + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + duration);
  oscillator.start();
  oscillator.stop(audio.currentTime + duration + 0.02);
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./service-worker.js").catch(() => {});
  }
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}
