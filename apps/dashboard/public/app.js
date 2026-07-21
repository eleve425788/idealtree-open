async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "content-type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

function el(id) {
  return document.getElementById(id);
}

function metric(label, value) {
  return `<div class="metric"><span class="k">${label}</span><span class="v">${value}</span></div>`;
}

async function refresh() {
  const status = await api("/api/status");
  el("live-pill").textContent = `live · ${status.sync.status}`;
  el("node-id").textContent = status.nodeId;
  el("metrics").innerHTML = [
    metric("Documents", status.database.documents),
    metric("Collections", status.database.collections.length),
    metric("Blobs", status.storage.blobs),
    metric("Sync queue", status.sync.queueSize),
    metric("Mesh peers", status.mesh.peers.length),
    metric("Cloud docs", status.cloud.documents),
  ].join("");

  el("mesh-addr").textContent = status.mesh.address || "—";
  el("cloud-url").textContent = status.cloud.url || "—";
  el("cloud-docs").textContent = `${status.cloud.documents} documents in hub`;

  el("mesh-peers").innerHTML = status.mesh.peers
    .map(
      (p) =>
        `<li><strong>${p.nodeId}</strong> · ${p.state}${p.address ? ` · ${p.address}` : ""}</li>`,
    )
    .join("") || "<li class='muted'>No mesh peers connected</li>";

  const select = el("model-select");
  const current = select.value;
  select.innerHTML = status.ai.models
    .filter((m) => m.kind !== "embed")
    .map((m) => `<option value="${m.id}">${m.name}</option>`)
    .join("");
  if (current) select.value = current;

  const docs = await api("/api/documents");
  el("doc-list").innerHTML = docs
    .slice()
    .reverse()
    .slice(0, 12)
    .map(
      (d) =>
        `<li><strong>${d.collection}/${d.id}</strong><br /><span class="mono">${JSON.stringify(d.data)}</span></li>`,
    )
    .join("") || "<li class='muted'>No documents yet</li>";
}

el("btn-refresh").addEventListener("click", () => {
  refresh().catch(showError);
});

el("btn-sync").addEventListener("click", async () => {
  el("btn-sync").disabled = true;
  try {
    await api("/api/sync", { method: "POST", body: "{}" });
    await refresh();
  } catch (err) {
    showError(err);
  } finally {
    el("btn-sync").disabled = false;
  }
});

el("doc-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  let data;
  try {
    data = JSON.parse(String(form.get("data") || "{}"));
  } catch {
    alert("JSON body must be valid JSON");
    return;
  }
  await api("/api/documents", {
    method: "POST",
    body: JSON.stringify({
      collection: form.get("collection"),
      id: form.get("id"),
      data,
    }),
  });
  event.target.reset();
  event.target.collection.value = "notes";
  event.target.data.value = '{"title":"Hello edge"}';
  await refresh();
});

el("ai-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  const result = await api("/api/ai/infer", {
    method: "POST",
    body: JSON.stringify({
      modelId: form.get("modelId"),
      prompt: form.get("prompt"),
      context: form.get("context") || undefined,
    }),
  });
  const out = el("ai-out");
  out.hidden = false;
  out.textContent = JSON.stringify(result, null, 2);
});

el("mesh-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  await api("/api/mesh/connect", {
    method: "POST",
    body: JSON.stringify({ address: form.get("address") }),
  });
  event.target.reset();
  await refresh();
});

function showError(err) {
  console.error(err);
  el("live-pill").textContent = `error · ${err.message || err}`;
}

refresh().catch(showError);
setInterval(() => {
  refresh().catch(() => {});
}, 5000);
