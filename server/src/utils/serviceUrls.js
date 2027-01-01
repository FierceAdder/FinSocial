const axios = require('axios');

/** Base URLs for internal HTTP calls (Docker, local, or split HTTPS on Render, etc.). */

function trimTrailingSlash(u) {
  return (u || '').replace(/\/+$/, '');
}

function mlBaseUrl() {
  const fromEnv = process.env.ML_SERVICE_URL;
  if (fromEnv) return trimTrailingSlash(fromEnv);
  const host = process.env.ML_SERVICE_HOST || 'localhost';
  const port = process.env.ML_SERVICE_PORT || '5001';
  return `http://${host}:${port}`;
}

function genAiBaseUrl() {
  const fromEnv = process.env.GEN_AI_SERVICE_URL;
  if (fromEnv) return trimTrailingSlash(fromEnv);
  const host = process.env.GEN_AI_SERVICE_HOST || 'localhost';
  const port = process.env.GEN_AI_SERVICE_PORT || '5002';
  return `http://${host}:${port}`;
}

/** POST to our ML or AI service with the shared key. Never use it for third parties. */
function internalPost(url, data, config = {}) {
  const key = process.env.INTERNAL_SERVICE_KEY?.trim();
  if (!key) return axios.post(url, data, config);
  return axios.post(url, data, { ...config, headers: { ...config.headers, 'X-Internal-Key': key } });
}

module.exports = { mlBaseUrl, genAiBaseUrl, internalPost };
