const fs = require("fs");
const path = require("path");
const axios = require("axios");
const cheerio = require("cheerio");
const UserAgent = require('user-agents');

const OUTPUT_DIR = path.join(__dirname, "output");
if (!fs.existsSync(OUTPUT_DIR)) fs.mkdirSync(OUTPUT_DIR);

const BASE_URL = "https://www.bbc.com/news/world";

// ✅ Fetch page HTML
async function fetchHtml(url) {
  try {
    const resp = await axios.get(url, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ~(KHTML, like Gecko) Chrome/114 Safari/537.36",
      },
    });
    console.log(`Fetched ${url} | length: ${resp.data.length}`);

    const rawFile = path.join(OUTPUT_DIR, "bbc-page-1.html");
    fs.writeFileSync(rawFile, resp.data, "utf-8");
    console.log("✅ Saved raw HTML to:", rawFile);

    return resp.data;
  } catch (err) {
    console.error("❌ Fetch error:", err.message);
    return null;
  }
}

// ✅ Extract JSON from __NEXT_DATA__
function extractJson(html) {
  const $ = cheerio.load(html);
  const rawJson = $("#__NEXT_DATA__").html();

  if (!rawJson) {
    console.error("❌ No __NEXT_DATA__ JSON found!");
    return null;
  }

  try {
    const parsed = JSON.parse(rawJson);

    // Save the whole NEXT_DATA for inspection
    const jsonFile = path.join(OUTPUT_DIR, "bbc-next-data.json");
    fs.writeFileSync(jsonFile, JSON.stringify(parsed, null, 2), "utf-8");
    // console.log("✅ Saved full __NEXT_DATA__ JSON to:", jsonFile);

    // Also print top-level keys for debugging
    // console.log("🔑 Top-level keys in NEXT_DATA:", Object.keys(parsed));

    return parsed;
  } catch (err) {
    console.error("❌ Failed to parse __NEXT_DATA__ JSON:", err.message);
    return null;
  }
}

// ✅ Extract articles from JSON
function parseArticles(json) {
  const pageData = json?.props?.pageProps?.page;
  if (!pageData) {
    console.error("❌ Unexpected JSON structure");
    return [];
  }

  const sectionKey = Object.keys(pageData).find((k) =>
    k.includes("world")
  );
  if (!sectionKey) {
    console.error("❌ No 'world' section found in JSON");
    return [];
  }

  const sections = pageData[sectionKey]?.sections || [];
  const articles = [];

  sections.forEach((section) => {
    if (section.content) {
      section.content.forEach((item) => {
        if (item.title) {
          articles.push({
            title: item.title,
            link: item.href?.startsWith("http")
              ? item.href
              : `https://www.bbc.com${item.href}`,
            description: item.description || null,
            image: item.image?.model?.blocks?.[0]?.src || null,
          });
        }
      });
    }
  });

  return articles;
}

// ✅ Save results to JSON
function saveArticles(articles) {
  const filePath = path.join(OUTPUT_DIR, "articles.json");
  fs.writeFileSync(
    filePath,
    JSON.stringify(
      {
        scrapedAt: new Date().toISOString(),
        count: articles.length,
        data: articles,
      },
      null,
      2
    ),
    "utf-8"
  );
  console.log(`✅ Saved ${articles.length} articles to ${filePath}`);
}

// ✅ Extract articles from DOM using Cheerio advanced selectors and DOM manipulation
function extractArticlesFromDom(html) {
  const $ = cheerio.load(html);

  // Remove unwanted elements (ads, footers, etc.)
  $("[data-component='ad-slot'], footer, .bbccom_display_none").remove(); // Remove ads and footers

  const articles = [];

  // Example: Select article cards using attribute selector and traversal
  // Use [attr=value], :nth-child, :contains, .find(), .parent(), .next()
  $("a[data-testid='internal-link']").each(function (i, el) {
    // Use .parent() to get the card wrapper
    const card = $(el).closest("[data-indexcard='true']");
    // Use .find() to get the first heading or span inside the link
    let title = $(el).find("h2, h3, span").first().text().trim();
    // Fallback: use link text if no heading found
    if (!title) title = $(el).text().trim();
    // Use [attr] selector for link
    const link = $(el).attr("href");
    // Use .find() and :nth-child for description (e.g., second <p> in card)
    let desc = card.find("p:nth-child(2)").text().trim();
    if (!desc) desc = card.find("p").first().text().trim();
    // Use .find() for image
    const img = card.find("img[src]").first().attr("src") || null;
    // Use :contains to filter out cards with certain text (e.g., skip if title contains 'BBC')
    if (title && !title.includes('BBC')) {
      articles.push({
        title,
        link: link && link.startsWith("http") ? link : link ? `https://www.bbc.com${link}` : null,
        description: desc || null,
        image: img,
      });
    }
  });

  // Example: Use .next() to get the next sibling text for the first article (demo only)
  if (articles.length > 0) {
    const firstLink = $("a[data-testid='internal-link']").first();
    const nextText = firstLink.next().text().trim();
    if (nextText) {
      articles[0].nextSiblingText = nextText; // Just to show .next() usage
    }
  }

  // Example: Filter out short titles (string/array method demo)
  return articles.filter((a) => a.title.length > 10);
}

// ✅ Extract next page link from DOM
function extractNextPageUrl(html) {
  const $ = cheerio.load(html);
  // BBC pagination: look for <a> with rel="next" or a button/link with 'Next' text
  let nextHref = $("a[rel='next']").attr("href");
  if (!nextHref) {
    // Fallback: look for a link/button containing 'Next'
    nextHref = $("a:contains('Next'), button:contains('Next')").attr("href");
  }
  if (nextHref && !nextHref.startsWith("http")) {
    nextHref = `https://www.bbc.com${nextHref}`;
  }
  return nextHref || null;
}

// ✅ Extract collection ID (UUID) from __NEXT_DATA__ JSON
function extractCollectionId(html) {
  const $ = cheerio.load(html);
  const rawJson = $("#__NEXT_DATA__").html();
  if (!rawJson) return null;
  try {
    const json = JSON.parse(rawJson);
    const pageData = json?.props?.pageProps?.page;
    if (!pageData) return null;
    // Find the first collectionId that is a UUID (not a URN)
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const key of Object.keys(pageData)) {
      const sections = pageData[key]?.sections || [];
      for (const section of sections) {
        if (section.collectionId && uuidRegex.test(section.collectionId)) {
          return section.collectionId;
        }
      }
    }
    return null;
  } catch {
    return null;
  }
}

// Helper: async sleep
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ✅ Fetch paginated articles from BBC APIcon
async function fetchPaginatedArticles(collectionId, maxPages = null, pageSize = 9) {
  const baseApi = `https://web-cdn.api.bbci.co.uk/xd/content-collection/${collectionId}`;
  const allArticles = [];
  let total = null;
  let numPages = null;
  let page = 0;
  let actualPagesFetched = 0;
  while (true) {
    const url = `${baseApi}?country=in&page=${page}&size=${pageSize}&path=%2Fnews%2Fworld`;
    const userAgent = new UserAgent().toString();
    try {
      const resp = await axios.get(url, {
        headers: {
          "accept": "*/*",
          "accept-language": "en-US,en;q=0.9",
          "origin": "https://www.bbc.com",
          "referer": "https://www.bbc.com/news/world",
          "user-agent": userAgent,
        },
      });
      const data = resp.data;
      if (page === 0) {
        total = data.total;
        if (!total) {
          console.warn("⚠️ Could not determine total articles, falling back to fixed maxPages.");
          if (!maxPages) maxPages = 3;
        } else {
          numPages = Math.ceil(total / pageSize);
          if (maxPages && maxPages < numPages) numPages = maxPages;
        }
        // console.log("\n--- BBC API page 0 full response ---\n", JSON.stringify(data, null, 2));
      }
      let pageArticles = [];
      if (Array.isArray(data.data)) {
        pageArticles = data.data.map(item => ({
          title: item.title,
          link: item.path ? `https://www.bbc.com${item.path}` : null,
          description: item.summary || null,
          image: item.indexImage?.model?.blocks?.src || null,
        }));
        allArticles.push(...pageArticles);
        // Save this page's articles to a separate file
        fs.writeFileSync(
          path.join(OUTPUT_DIR, `bbc-api-articles-page-${page + 1}.json`),
          JSON.stringify(pageArticles, null, 2),
          "utf-8"
        );
      }
      actualPagesFetched++;
      console.log(`✅ Page ${page + 1}: Found ${pageArticles.length} articles.`);
      // Stop if less than pageSize returned (last page)
      if (!data.data || data.data.length < pageSize) break;
      // If numPages is set, stop after last page
      if (numPages && page + 1 >= numPages) break;
      page++;
      // Rate limiting: random delay between 500ms and 1500ms
      const delay = 500 + Math.floor(Math.random() * 1000);
      console.log(`⏳ Waiting ${delay}ms before next page...`);
      await sleep(delay);
    } catch (err) {
      console.error(`❌ API fetch error (page ${page}):`, err.message);
      break;
    }
  }
  console.log(`\n📄 Total pages fetched: ${actualPagesFetched}`);
  console.log(`📰 Total articles (before cleaning): ${allArticles.length}`);
  return allArticles;
}

// Custom validation and string parsing for articles
function cleanAndValidateArticles(articles) {
  return articles
    .map(article => ({
      ...article,
      title: article.title
        ? article.title.trim().replace(/\s+/g, ' ').replace(/[^\w\s.,'\-]/g, '') // remove unwanted chars
        : '',
      description: article.description
        ? article.description.trim().replace(/<[^>]*>/g, '') // remove HTML tags
        : '',
      link: article.link && article.link.startsWith('http') ? article.link : null,
    }))
    .filter(article =>
      article.title.length > 10 && // title must be at least 10 chars
      article.description.length > 30 && // description must be at least 30 chars
      article.link // must have a valid link
    )
    .filter((article, idx, arr) =>
      arr.findIndex(a => a.title === article.title) === idx // remove duplicates by title
    );
}

// ✅ Main function
async function run() {
  console.log("🚀 Starting BBC scraper...");

  // Get maxPages from user input (command-line argument)
  let userMaxPages = process.argv[2] ? parseInt(process.argv[2], 10) : null;
  if (userMaxPages !== null && (!Number.isFinite(userMaxPages) || userMaxPages < 1)) {
    console.warn(`⚠️ Invalid page count '${process.argv[2]}', must be a positive integer. Exiting.`);
    process.exit(1);
  }

  // --- API-based pagination extraction ---
  const html = await fetchHtml(BASE_URL);
  if (!html) return;
  const collectionId = extractCollectionId(html);
  if (!collectionId) {
    console.error("❌ Could not extract collectionId from page.");
  } else {
    console.log("🔗 Found collectionId:", collectionId);
    // Use userMaxPages if provided, otherwise fetch all pages
    const apiArticles = await fetchPaginatedArticles(collectionId, userMaxPages, 9);
    const cleanedArticles = cleanAndValidateArticles(apiArticles);
    console.log(`✅ API: Extracted ${cleanedArticles.length} cleaned/validated articles from paginated API.`);
    fs.writeFileSync(
      path.join(OUTPUT_DIR, "bbc-api-articles-all.json"),
      JSON.stringify(cleanedArticles, null, 2),
      "utf-8"
    );
  }

  // --- DOM-based extraction (first page only) ---
  const domArticles = extractArticlesFromDom(html);
  const cleanedDomArticles = cleanAndValidateArticles(domArticles);
  if (cleanedDomArticles.length === 0) {
    console.warn("⚠️ No DOM articles extracted.");
  } else {
    // console.log("✅ DOM Extracted sample:", cleanedDomArticles[0]);
  }
  fs.writeFileSync(
    path.join(OUTPUT_DIR, "bbc-dom-articles.json"),
    JSON.stringify(cleanedDomArticles, null, 2),
    "utf-8"
  );

  // --- Existing JSON-based extraction for first page only ---
  const json = extractJson(html);
  if (!json) return;
  const articles = parseArticles(json);
  if (articles.length === 0) {
    console.warn("⚠️ No articles extracted.");
  } else {
    // console.log("✅ Extracted sample:", articles[0]);
  }
  saveArticles(articles);
  console.log("🎉 Scraping complete.");
}

run();
