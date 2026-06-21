const $ = (id) => document.getElementById(id);
const qEl = $("q"), dd = $("dropdown"), statusEl = $("status"),
      sourceEl = $("source"), answerEl = $("answer"), trendingEl = $("trending");

let items = [];
let active = -1;
let debounce = null;

const rank = () => document.querySelector('input[name="rank"]:checked').value;

qEl.addEventListener("input", () => {
  clearTimeout(debounce);
  debounce = setTimeout(fetchSuggestions, 150);
});

document.querySelectorAll('input[name="rank"]').forEach((r) =>
  r.addEventListener("change", fetchSuggestions));

async function fetchSuggestions() {
  const q = qEl.value.trim();
  if (!q) { hideDropdown(); sourceEl.textContent = "—"; sourceEl.className = "badge"; return; }
  statusEl.textContent = "loading…"; statusEl.className = "status";
  try {
    const res = await fetch(`/autocomplete?q=${encodeURIComponent(q)}&rank=${rank()}`);
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    items = data.suggestions || [];
    active = -1;
    renderDropdown();
    const hit = data.source === "cache";
    sourceEl.textContent = hit ? `cache HIT · ${data.node}`
      : data.source === "trie" ? `cache MISS → trie · ${data.node || ""}`
      : data.source;
    sourceEl.className = "badge " + (hit ? "hit" : data.source === "trie" ? "miss" : "");
    statusEl.textContent = items.length ? "" : "no matches";
  } catch (e) {
    statusEl.textContent = "Error: " + e.message;
    statusEl.className = "status err";
    hideDropdown();
  }
}

function renderDropdown() {
  if (!items.length) { hideDropdown(); return; }
  dd.innerHTML = items.map((it, i) =>
    `<div class="item ${i === active ? "active" : ""}" data-i="${i}">
       <span>${escapeHtml(it.term)}</span><span class="c">${it.hits.toLocaleString()}</span>
     </div>`).join("");
  dd.style.display = "block";
  dd.querySelectorAll(".item").forEach((el) =>
    el.addEventListener("mousedown", (ev) => { ev.preventDefault(); submit(items[+el.dataset.i].term); }));
}

function hideDropdown() { dd.style.display = "none"; items = []; active = -1; }

qEl.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown") { e.preventDefault(); active = Math.min(active + 1, items.length - 1); renderDropdown(); }
  else if (e.key === "ArrowUp") { e.preventDefault(); active = Math.max(active - 1, -1); renderDropdown(); }
  else if (e.key === "Enter") { e.preventDefault(); submit(active >= 0 ? items[active].term : qEl.value.trim()); }
  else if (e.key === "Escape") { hideDropdown(); }
});

$("go").addEventListener("click", () => submit(qEl.value.trim()));

async function submit(term) {
  if (!term) return;
  qEl.value = term;
  hideDropdown();
  try {
    const res = await fetch("/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ term }),
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    answerEl.style.display = "block";
    answerEl.style.color = "";
    answerEl.textContent = `${data.status}: "${term}"`;
    setTimeout(loadTrending, 400);
  } catch (e) {
    answerEl.style.display = "block";
    answerEl.style.color = "#ff8080";
    answerEl.textContent = "Error submitting: " + e.message;
  }
}

async function loadTrending() {
  try {
    const res = await fetch("/trending?limit=10");
    const data = await res.json();
    const list = data.trending || [];
    trendingEl.innerHTML = list.length
      ? list.map((t, i) => `<div class="trend"><span>${i + 1}. ${escapeHtml(t.term)}</span><span class="s">${t.score}</span></div>`).join("")
      : '<div class="trend"><span>No activity yet — submit a search.</span></div>';
  } catch {
    trendingEl.innerHTML = '<div class="trend"><span>trending unavailable</span></div>';
  }
}

function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

document.addEventListener("click", (e) => { if (!dd.contains(e.target) && e.target !== qEl) hideDropdown(); });
loadTrending();
setInterval(loadTrending, 5000);
