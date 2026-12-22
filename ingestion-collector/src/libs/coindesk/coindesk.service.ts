import axios from 'axios';
import { createHash } from 'crypto';
import { env } from 'src/config';
import { KafkaNewsItem } from 'src/modules/kafka/schema';

interface RssFeedSource {
  sourceId: string;
  sourceName: string;
  url: string;
}

const RSS_FEEDS: RssFeedSource[] = [
  {
    sourceId: 'coindesk-rss',
    sourceName: 'CoinDesk',
    url: 'https://www.coindesk.com/arc/outboundfeeds/rss/?outputType=xml',
  },
  {
    sourceId: 'cointelegraph-rss',
    sourceName: 'Cointelegraph',
    url: 'https://cointelegraph.com/rss',
  },
  {
    sourceId: 'decrypt-rss',
    sourceName: 'Decrypt',
    url: 'https://decrypt.co/feed',
  },
];

const POSITIVE_KEYWORDS = [
  'surge', 'surges', 'surging', 'rally', 'rallies', 'bull', 'bullish', 'gain',
  'gains', 'soar', 'soars', 'soaring', 'jump', 'jumps', 'high', 'record',
  'approve', 'approved', 'approval', 'launch', 'launches', 'adopt',
  'adoption', 'upgrade', 'partnership', 'breakout', 'inflow', 'inflows',
  'boost', 'boosts', 'recover', 'recovery', 'rebound', 'buy', 'growth',
  'milestone', 'win', 'wins', 'positive', 'optimism',
];

const NEGATIVE_KEYWORDS = [
  'crash', 'crashes', 'plunge', 'plunges', 'drop', 'drops', 'fall', 'falls',
  'bear', 'bearish', 'selloff', 'sell-off', 'hack', 'hacked', 'breach', 'exploit',
  'scam', 'fraud', 'lawsuit', 'sue', 'sues', 'sued', 'ban', 'bans', 'banned',
  'sec', 'outflow', 'outflows', 'loss', 'losses', 'slump', 'decline', 'declines',
  'down', 'fear', 'warning', 'risk', 'liquidation', 'liquidations', 'bankrupt',
  'bankruptcy', 'fine', 'fined', 'investigation', 'attack', 'theft', 'stolen',
  'delay', 'delayed', 'reject', 'rejected',
];

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCodePoint(parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

function stripTags(input: string): string {
  return decodeHtmlEntities(input)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tagName: string): string {
  const regex = new RegExp(
    `<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`,
    'i',
  );
  const match = block.match(regex);
  return match ? match[1] : '';
}

function extractAllTags(block: string, tagName: string): string[] {
  const regex = new RegExp(
    `<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`,
    'gi',
  );
  const results: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(block)) !== null) {
    const cleaned = stripTags(match[1]);
    if (cleaned) results.push(cleaned);
  }
  return results;
}

function extractImageUrl(block: string): string {
  const mediaMatch = block.match(/<media:content[^>]*\burl="([^"]+)"/i);
  if (mediaMatch) return decodeHtmlEntities(mediaMatch[1]);
  const enclosureMatch = block.match(/<enclosure[^>]*\burl="([^"]+)"/i);
  if (enclosureMatch) return decodeHtmlEntities(enclosureMatch[1]);
  const imgMatch = block.match(/<img[^>]*\bsrc="([^"]+)"/i);
  if (imgMatch) return decodeHtmlEntities(imgMatch[1]);
  return '';
}

function stableNumericId(seed: string): number {
  const hex = createHash('sha256').update(seed).digest('hex').slice(0, 12);
  // 12 hex chars = 48 bits <= Number.MAX_SAFE_INTEGER (53 bits) and fits UInt64
  return parseInt(hex, 16);
}

function classifySentiment(text: string): 'positive' | 'negative' | 'neutral' {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter(Boolean);
  let score = 0;
  for (const token of tokens) {
    if (POSITIVE_KEYWORDS.includes(token)) score += 1;
    if (NEGATIVE_KEYWORDS.includes(token)) score -= 1;
  }
  if (score > 0) return 'positive';
  if (score < 0) return 'negative';
  return 'neutral';
}

function parseRssItems(xml: string, source: RssFeedSource): KafkaNewsItem[] {
  const items: KafkaNewsItem[] = [];
  const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/gi) ?? [];

  for (const block of itemMatches) {
    const title = stripTags(extractTag(block, 'title'));
    const url = stripTags(extractTag(block, 'link'));
    const guid = stripTags(extractTag(block, 'guid')) || url;
    const pubDateRaw = stripTags(extractTag(block, 'pubDate'));
    const parsedMs = Date.parse(pubDateRaw);
    if (!title || !guid || !Number.isFinite(parsedMs)) continue;

    const description = stripTags(extractTag(block, 'description'));
    const authors = stripTags(extractTag(block, 'dc:creator')) || source.sourceName;
    const categories = Array.from(new Set(extractAllTags(block, 'category')));
    const imageUrl = extractImageUrl(block);
    const publishedOn = Math.floor(parsedMs / 1000);
    const sentiment = classifySentiment(`${title} ${description}`);

    items.push({
      id: stableNumericId(`${source.sourceId}:${guid}`),
      type: 'rss',
      guid,
      url,
      publishedOn,
      imageUrl,
      title,
      subtitle: description,
      authors,
      sourceId: source.sourceId,
      rawBody: description,
      keywords: categories.join('|'),
      sentiment,
      sourceName: source.sourceName,
      categories,
    });
  }

  return items;
}

export namespace CoindeskAdapter {
  let index = 0;

  export function hasApiKeys(): boolean {
    return env.coindesk.apiKeys.length > 0;
  }

  export function getApiKey() {
    if (!env.coindesk.apiKeys.length) {
      return undefined;
    }

    const apiKey = env.coindesk.apiKeys[index];
    index = (index + 1) % env.coindesk.apiKeys.length;
    return apiKey;
  }

  export async function fetchRssNews(limit: number = 100): Promise<KafkaNewsItem[]> {
    const settled = await Promise.allSettled(
      RSS_FEEDS.map(async (source) => {
        const response = await axios.get<string>(source.url, {
          timeout: 15000,
          responseType: 'text',
          headers: {
            'User-Agent': 'CryptoBigDataCollector/1.0',
            Accept: 'application/rss+xml, application/xml, text/xml',
          },
        });
        return parseRssItems(response.data, source);
      }),
    );

    const byId = new Map<number, KafkaNewsItem>();
    for (const result of settled) {
      if (result.status === 'fulfilled') {
        for (const item of result.value) {
          byId.set(item.id, item);
        }
      }
    }

    return Array.from(byId.values())
      .sort((a, b) => b.publishedOn - a.publishedOn)
      .slice(0, limit);
  }

  export async function fetchCoinDeskNews(
    toTime: number,
    limit: number = 100,
  ): Promise<KafkaNewsItem[]> {
    if (!hasApiKeys()) {
      return fetchRssNews(limit);
    }

    const response = await axios.get(
      'https://data-api.coindesk.com/news/v1/article/list',
      {
        params: {
          lang: 'EN',
          limit,
          to_ts: toTime,
          api_key: getApiKey(),
        },
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
        },
      },
    );

    return (response.data.Data ?? []).map((item) => {
      return {
        id: item.ID,
        type: item.TYPE,
        guid: item.GUID,
        url: item.URL,
        publishedOn: item.PUBLISHED_ON,
        imageUrl: item.IMAGE_URL,
        title: item.TITLE,
        subtitle: item.SUBTITLE,
        authors: item.AUTHORS,
        sourceId: item.SOURCE_ID,
        rawBody: item.BODY,
        keywords: item.KEYWORDS,
        sentiment: item.SENTIMENT,
        sourceName: item.SOURCE_DATA?.NAME,
        categories: (item.CATEGORY_DATA ?? []).map((cat) => cat.CATEGORY),
      };
    });
  }
}
