const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();
const defaultApiUrl = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
  ? 'http://localhost:5000/api'
  : 'https://skill-connect-labs.onrender.com/api';
const apiUrl = configuredApiUrl || defaultApiUrl;
const API = `${/^[a-z][a-z\d+.-]*:\/\//i.test(apiUrl) ? apiUrl : `https://${apiUrl}`}`.replace(/\/$/, '');

function junkToken(token) {
  return !token || token === 'undefined' || token === 'null';
}

export function sessionToken() {
  let token = '';
  try {
    token = localStorage.getItem('token') || '';
  } catch {
    return '';
  }
  if (!token) return '';
  if (junkToken(token)) {
    clearSession();
    return '';
  }
  return token;
}

export function storeSession(token, user) {
  if (junkToken(token) || typeof token !== 'string' || token.length < 20 || !user?.id || !user?.role) {
    throw new Error('Sign-in did not return a session. Try again.');
  }
  localStorage.setItem('token', token);
  localStorage.setItem('user', JSON.stringify({
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  }));
}

export function clearSession() {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  localStorage.removeItem('googleRole');
  localStorage.removeItem('googleAcceptedTerms');
}

export function authHeaders() {
  const token = sessionToken();
  return {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

export async function request(path, options = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeout || 10000);
  try {
    const response = await fetch(`${API}${path}`, {
      ...options,
      signal: controller.signal,
      headers: { ...authHeaders(), ...(options.headers || {}) },
    });
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { message: 'The server returned an invalid response.' }; }
    if (!response.ok) {
      const error = new Error(data.message || 'Something went wrong.');
      error.code = data.code;
      error.status = response.status;
      error.suspensionReason = data.suspensionReason;
      throw error;
    }
    return data;
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('The connection is taking too long. Check your network and try again.');
    if (error instanceof TypeError) throw new Error('Could not reach SkillConnect-LABS. Check your internet connection and try again.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function uploadFile(file, kind) {
  const uploadFileValue = file?.type?.startsWith('image/') ? await compressImage(file) : file;
  const form = new FormData();
  form.append('file', uploadFileValue);
  form.append('kind', kind);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  const token = sessionToken();
  const response = await fetch(`${API}/uploads`, { method: 'POST', signal: controller.signal, headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form });
  clearTimeout(timeout);
  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch { data = { message: 'The server returned an invalid response.' }; }
  if (!response.ok) throw new Error(data.message || 'Photo upload failed.');
  return data;
}

async function compressImage(file) {
  if (file.size < 700 * 1024 || typeof createImageBitmap !== 'function') return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
    return blob ? new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

export function go(path) {
  window.location.hash = path;
}
