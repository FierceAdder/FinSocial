const axios = require('axios');
const prisma = require('../utils/prisma');
const logger = require('../utils/logger');

const { DAY_MS, marketDayEnd } = require('../utils/marketClock');
const { mlBaseUrl, genAiBaseUrl, internalPost } = require('../utils/serviceUrls');
const ML_URL = mlBaseUrl();
const GEN_AI_URL = genAiBaseUrl();

const WINDOW_DAYS = 7;

/**
 * News for the week up to the market date only. /top-headlines takes no dates, so it is not used.
 * NewsAPI's free plan reaches back about a month, so it may refuse this window: then there is no news.
 */
async function fetchFromNewsApi(apiKey) {
  const to = marketDayEnd();
  try {
    const { data } = await axios.get('https://newsapi.org/v2/everything', {
      params: {
        q: 'India stock market OR NSE OR BSE OR Nifty',
        language: 'en',
        sortBy: 'publishedAt',
        from: new Date(to.getTime() - WINDOW_DAYS * DAY_MS).toISOString().slice(0, 19),
        to: to.toISOString().slice(0, 19),
        pageSize: 15,
      },
      headers: { 'X-Api-Key': apiKey },
      timeout: 12000,
    });
    if (data?.status === 'error') throw new Error(data.message || 'NewsAPI everything failed');
    return (data?.articles || []).filter((a) => new Date(a.publishedAt) <= to);
  } catch (e) {
    throw new Error(e.response?.data?.message || e.message);
  }
}

async function ingestArticle(article) {
  if (!article.url || !article.title) return null;

  const exists = await prisma.newsArticle.findUnique({ where: { url: article.url } });
  if (exists) return null;

  let summary = null; // the page shows the article's own description instead
  let tickers = [];

  try {
    const summaryRes = await internalPost(
      `${GEN_AI_URL}/summarize-news`,
      {
        title: article.title,
        description: article.description,
        content: article.content,
        url: article.url,
      },
      { timeout: 20000 },
    );
    // Only a real model reply: without one the AI service sends a stock sentence.
    if (summaryRes.data.gemini_model) summary = summaryRes.data.summary || null;
    tickers = summaryRes.data.tickers || [];
  } catch (err) {
    logger.warn('[News] Summarization skipped', { title: article.title?.slice(0, 40), error: err.message });
  }

  let sentiment = 'neutral';
  try {
    const sentRes = await internalPost(
      `${ML_URL}/sentiment-batch`,
      { texts: [`${article.title}. ${summary || article.description || ''}`] },
      { timeout: 10000 },
    );
    const result = sentRes.data.results?.[0];
    if (result?.label) sentiment = result.label;
  } catch (err) {
    logger.warn('[News] Sentiment skipped', { error: err.message });
  }

  const publishedAt = article.publishedAt ? new Date(article.publishedAt) : new Date();
  if (Number.isNaN(publishedAt.getTime())) {
    return null;
  }

  return prisma.newsArticle.create({
    data: {
      url: article.url,
      title: article.title,
      description: article.description || null,
      content: article.content || null,
      summary,
      source: article.source?.name || 'NewsAPI',
      tickers,
      sentiment,
      publishedAt,
    },
  });
}

/**
 * Fetch from NewsAPI and persist new articles.
 * @returns {{ fetched: number, saved: number, error?: string }}
 */
async function fetchAndStoreNews() {
  const apiKey = process.env.NEWSAPI_KEY?.trim();
  if (!apiKey) {
    return { fetched: 0, saved: 0, error: 'NEWSAPI_KEY not configured' };
  }

  let articles;
  try {
    articles = await fetchFromNewsApi(apiKey);
  } catch (e) {
    logger.error('[News] NewsAPI fetch failed', { error: e.message });
    return { fetched: 0, saved: 0, error: e.message };
  }

  let saved = 0;
  let skipped = 0;
  const savedArticles = [];

  for (const article of articles) {
    try {
      const row = await ingestArticle(article);
      if (row) {
        saved += 1;
        savedArticles.push(row);
        if (global.io) {
          global.io.emit('feed:news', {
            id: row.id,
            title: row.title,
            summary: row.summary,
            sentiment: row.sentiment,
            tickers: row.tickers,
            source: row.source,
            url: row.url,
            publishedAt: row.publishedAt,
          });
        }
      } else {
        skipped += 1;
      }
    } catch (err) {
      logger.warn('[News] Ingest failed', { url: article.url, error: err.message });
    }
  }

  logger.info('[News] Fetch complete', { fetched: articles.length, saved, skipped });
  const result = { fetched: articles.length, saved, skipped };
  if (saved === 0 && articles.length > 0) {
    result.message = 'No new headlines — everything from NewsAPI is already in your feed.';
  }
  return result;
}

module.exports = { fetchAndStoreNews };
