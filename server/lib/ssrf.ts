import dns from 'node:dns/promises';
import net from 'node:net';

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('fe80')) return true;
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice('::ffff:'.length);
      if (net.isIPv4(mapped)) return isPrivateIp(mapped);
    }
    return false;
  }
  return true;
}

export async function validatePublicUrl(rawUrl: string): Promise<{
  url: URL;
  dnsResolved: boolean;
}> {
  const normalized = rawUrl.startsWith('http://') || rawUrl.startsWith('https://')
    ? rawUrl
    : `https://${rawUrl}`;

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error('Please provide a valid website URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS website URLs are supported.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Private or local network URLs are not permitted.');
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('Private IP addresses are not permitted.');
    }
    return { url: parsed, dnsResolved: true };
  }

  const records = await dns.lookup(host, { all: true }).catch(() => []);
  if (records.length === 0) {
    return { url: parsed, dnsResolved: false };
  }

  for (const record of records) {
    if (isPrivateIp(record.address)) {
      throw new Error('Resolved IP address belongs to a restricted network.');
    }
  }

  return { url: parsed, dnsResolved: true };
}

export async function fetchWebsiteSnapshot(rawUrl: string): Promise<{
  url: string;
  title: string;
  metaDescription: string;
  textContent: string;
  fetchSucceeded: boolean;
}> {
  const { url: safeUrl, dnsResolved } = await validatePublicUrl(rawUrl);
  if (!dnsResolved) {
    return {
      url: safeUrl.toString(),
      title: safeUrl.hostname,
      metaDescription: '',
      textContent: '',
      fetchSucceeded: false,
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const response = await fetch(safeUrl.toString(), {
      method: 'GET',
      signal: controller.signal,
      redirect: 'manual',
      headers: {
        'User-Agent': 'AdPilotAI-WebsiteAnalyzer/1.0 (+https://adpilot.ai)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      },
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (location) {
        const redirected = new URL(location, safeUrl);
        const redirectCheck = await validatePublicUrl(redirected.toString());
        if (redirectCheck.dnsResolved) {
          const res2 = await fetch(redirectCheck.url.toString(), {
            method: 'GET',
            signal: controller.signal,
            redirect: 'manual',
            headers: {
              'User-Agent': 'AdPilotAI-WebsiteAnalyzer/1.0 (+https://adpilot.ai)',
              Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
            },
          });
          if (res2.ok) {
            return parseHtmlSnapshot(redirectCheck.url.toString(), await res2.text());
          }
        }
      }
    }

    if (!response.ok) {
      return {
        url: safeUrl.toString(),
        title: safeUrl.hostname,
        metaDescription: '',
        textContent: '',
        fetchSucceeded: false,
      };
    }

    const html = (await response.text()).slice(0, 250_000);
    return parseHtmlSnapshot(safeUrl.toString(), html);
  } catch {
    return {
      url: safeUrl.toString(),
      title: safeUrl.hostname,
      metaDescription: '',
      textContent: '',
      fetchSucceeded: false,
    };
  } finally {
    clearTimeout(timeout);
  }
}

function parseHtmlSnapshot(url: string, html: string) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch =
    html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) ||
    html.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i);

  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 12_000);

  return {
    url,
    title: titleMatch?.[1]?.replace(/\s+/g, ' ').trim() || url,
    metaDescription: descMatch?.[1]?.trim() || '',
    textContent: cleaned,
    fetchSucceeded: cleaned.length > 40,
  };
}
