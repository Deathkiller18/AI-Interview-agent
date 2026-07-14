const BASE = "/api";

async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || `Request failed (${res.status})`);
  }
  return res.json();
}

export const api = {
  listSkills: () => request("/skills"),
  startSession: (user_id, skill_name, duration_minutes) =>
    request("/session/start", {
      method: "POST",
      body: JSON.stringify({ user_id, skill_name, duration_minutes }),
    }),
  sendMessage: (sessionId, message) =>
    request(`/session/${sessionId}/message`, {
      method: "POST",
      body: JSON.stringify({ message }),
    }),
  getSession: (sessionId) => request(`/session/${sessionId}`),
  endSession: (sessionId) => request(`/session/${sessionId}/end`, { method: "POST" }),
  getResult: (sessionId) => request(`/session/${sessionId}/result`),
};
