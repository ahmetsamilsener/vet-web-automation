import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { getConfig } from '../config.js';
import {
  ISTANBUL_DISTRICTS,
  detectDistrict,
  normalizeTurkishPhone
} from '../utils/istanbul.js';

/**
 * Finds an installed Chromium-based browser on Windows/macOS/Linux so we don't
 * require a separate 300MB Playwright browser download.
 */
export function findBrowserExecutable(configuredPath = '') {
  if (configuredPath && fs.existsSync(configuredPath)) {
    return configuredPath;
  }
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return '';
}

/**
 * Filters a raw list of places and keeps only veterinary clinics WITHOUT a website.
 */
export function filterClinicsWithoutWebsite(places = []) {
  return places
    .filter((p) => {
      const site = (p.website_url || '').trim();
      return site.length === 0;
    })
    .map((p) => {
      const phoneInfo = normalizeTurkishPhone(p.phone || '');
      return {
        ...p,
        phone: phoneInfo.formatted || p.phone || '',
        whatsapp_number: p.whatsapp_number || phoneInfo.whatsappDigits || '',
        website_url: '',
        has_website: 0
      };
    });
}

/**
 * Collects Istanbul veterinary clinics using the official Google Places API (New v1).
 * Only clinics with NO websiteUri are returned.
 */
export async function collectViaGooglePlaces({
  apiKey,
  districts = ['Kadıköy', 'Beşiktaş', 'Şişli'],
  maxPerDistrict = 20,
  onProgress = () => {}
}) {
  if (!apiKey) {
    throw new Error('GOOGLE_PLACES_API_KEY tanımlı değil.');
  }

  const collected = [];
  const fieldMask = [
    'places.id',
    'places.displayName',
    'places.formattedAddress',
    'places.nationalPhoneNumber',
    'places.internationalPhoneNumber',
    'places.websiteUri',
    'places.rating',
    'places.userRatingCount',
    'places.googleMapsUri',
    'places.regularOpeningHours.weekdayDescriptions',
    'places.reviews',
    'places.primaryTypeDisplayName'
  ].join(',');

  for (const district of districts) {
    onProgress({ stage: 'places_search', district, message: `${district} taranıyor (Google Places API)...` });

    let pageToken = '';
    let districtCount = 0;

    do {
      const body = {
        textQuery: `veteriner kliniği ${district} İstanbul`,
        languageCode: 'tr',
        regionCode: 'TR',
        pageSize: Math.min(20, maxPerDistrict - districtCount)
      };
      if (pageToken) body.pageToken = pageToken;

      const resp = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-FieldMask': `${fieldMask},nextPageToken`
        },
        body: JSON.stringify(body)
      });

      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`Google Places API hatası (${resp.status}): ${errText}`);
      }

      const data = await resp.json();
      const places = data.places || [];

      for (const place of places) {
        districtCount += 1;
        const websiteUri = (place.websiteUri || '').trim();
        if (websiteUri) {
          // Skip clinics that already have a website
          continue;
        }

        const rawPhone = place.nationalPhoneNumber || place.internationalPhoneNumber || '';
        const phoneInfo = normalizeTurkishPhone(rawPhone);
        const address = place.formattedAddress || '';

        const reviews = (place.reviews || [])
          .slice(0, 3)
          .map((r) => ({
            author: r.authorAttribution?.displayName || 'Danışan',
            rating: r.rating || 5,
            text: r.text?.text || ''
          }))
          .filter((r) => r.text);

        collected.push({
          place_id: place.id,
          name: place.displayName?.text || 'Veteriner Kliniği',
          district: detectDistrict(address, district),
          address,
          phone: phoneInfo.formatted || rawPhone,
          whatsapp_number: phoneInfo.whatsappDigits || '',
          email: '',
          website_url: '',
          rating: place.rating ?? null,
          review_count: place.userRatingCount || 0,
          categories: place.primaryTypeDisplayName?.text || 'Veteriner Kliniği',
          opening_hours: (place.regularOpeningHours?.weekdayDescriptions || []).join(' | '),
          reviews,
          google_maps_url: place.googleMapsUri || '',
          source: 'google_places_api'
        });
      }

      pageToken = data.nextPageToken || '';
      if (pageToken && districtCount < maxPerDistrict) {
        await new Promise((r) => setTimeout(r, 1500));
      } else {
        pageToken = '';
      }
    } while (pageToken && districtCount < maxPerDistrict);
  }

  return filterClinicsWithoutWebsite(collected);
}

/**
 * Scrapes Google Maps directly with Playwright (Chromium/Edge) for veterinary clinics
 * in Istanbul districts that do NOT have a website listed on their Google Maps profile.
 */
export async function collectViaPlaywright({
  districts = ['Kadıköy'],
  maxPerDistrict = 15,
  browserExecutablePath = '',
  onProgress = () => {}
}) {
  const executablePath = findBrowserExecutable(browserExecutablePath);
  const launchOpts = {
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--lang=tr-TR']
  };

  if (executablePath) {
    launchOpts.executablePath = executablePath;
  } else {
    launchOpts.channel = 'msedge';
  }

  const browser = await chromium.launch(launchOpts);
  const context = await browser.newContext({
    locale: 'tr-TR',
    viewport: { width: 1366, height: 900 }
  });
  const page = await context.newPage();

  const collected = [];

  try {
    for (const district of districts) {
      onProgress({
        stage: 'playwright_search',
        district,
        message: `${district} Google Haritalar üzerinde taranıyor...`
      });

      const query = encodeURIComponent(`veteriner kliniği ${district} İstanbul`);
      await page.goto(`https://www.google.com/maps/search/${query}?hl=tr`, {
        waitUntil: 'domcontentloaded',
        timeout: 45000
      });

      // Handle Google consent banner if present
      try {
        const acceptBtn = page.locator('button:has-text("Tümünü kabul et"), button:has-text("Accept all")').first();
        if (await acceptBtn.isVisible({ timeout: 3000 })) {
          await acceptBtn.click();
          await page.waitForTimeout(1500);
        }
      } catch {
        // Consent screen not shown
      }

      // Wait for results feed
      await page.waitForSelector('div[role="feed"], a[href*="/maps/place/"]', { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(2000);

      // Scroll results list to load up to maxPerDistrict entries
      const seenLinks = new Set();
      for (let scroll = 0; scroll < 8; scroll++) {
        const links = await page.$$eval('a[href*="/maps/place/"]', (els) =>
          els.map((el) => el.href).filter(Boolean)
        );
        for (const href of links) seenLinks.add(href);
        if (seenLinks.size >= maxPerDistrict) break;

        await page.evaluate(() => {
          const feed = document.querySelector('div[role="feed"]');
          if (feed) feed.scrollBy(0, 1200);
        });
        await page.waitForTimeout(1200);
      }

      const placeUrls = Array.from(seenLinks).slice(0, maxPerDistrict);
      onProgress({
        stage: 'playwright_details',
        district,
        message: `${district} için ${placeUrls.length} klinik profili kontrol ediliyor...`
      });

      for (const url of placeUrls) {
        try {
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
          await page.waitForTimeout(1500);

          const details = await page.evaluate(() => {
            const name = document.querySelector('h1')?.textContent?.trim() || '';
            const websiteBtn =
              document.querySelector('a[data-item-id="authority"]') ||
              document.querySelector('a[aria-label*="Web sitesi"]') ||
              document.querySelector('a[aria-label*="Website"]');
            const websiteUrl = websiteBtn ? websiteBtn.getAttribute('href') || '' : '';

            const addressBtn =
              document.querySelector('button[data-item-id="address"]') ||
              document.querySelector('button[aria-label*="Adres"]');
            const address = addressBtn
              ? addressBtn.textContent?.replace(/^Adres:\s*/i, '').trim() || ''
              : '';

            const phoneBtn =
              document.querySelector('button[data-item-id^="phone:"]') ||
              document.querySelector('button[aria-label*="Telefon"]');
            const phone = phoneBtn
              ? phoneBtn.textContent?.replace(/^Telefon:\s*/i, '').trim() || ''
              : '';

            const ratingText =
              document.querySelector('div.F7nice span[aria-hidden="true"]')?.textContent?.trim() || '';
            const rating = ratingText ? parseFloat(ratingText.replace(',', '.')) : null;

            const reviewCountText =
              document.querySelector('div.F7nice span[aria-label*="yorum"], div.F7nice span[aria-label*="review"]')?.textContent || '';
            const reviewMatch = reviewCountText.replace(/\./g, '').match(/\d+/);
            const reviewCount = reviewMatch ? parseInt(reviewMatch[0], 10) : 0;

            return {
              name,
              websiteUrl,
              address,
              phone,
              rating: Number.isFinite(rating) ? rating : null,
              reviewCount
            };
          });

          if (!details.name || details.websiteUrl) {
            // Skip if name empty or clinic already has a website
            continue;
          }

          const phoneInfo = normalizeTurkishPhone(details.phone);
          collected.push({
            place_id: '',
            name: details.name,
            district: detectDistrict(details.address, district),
            address: details.address,
            phone: phoneInfo.formatted || details.phone,
            whatsapp_number: phoneInfo.whatsappDigits || '',
            email: '',
            website_url: '',
            rating: details.rating,
            review_count: details.reviewCount,
            categories: 'Veteriner Kliniği',
            opening_hours: '',
            reviews: [],
            google_maps_url: url,
            source: 'google_maps_playwright'
          });
        } catch {
          // Continue to next clinic if single card fails
        }
      }
    }
  } finally {
    await browser.close();
  }

  return filterClinicsWithoutWebsite(collected);
}

/**
 * Parses imported CSV/JSON lead records and filters to those without websites.
 */
export function parseImportedClinics(records = []) {
  const mapped = records.map((row) => {
    const rawPhone = row.phone || row.telefon || '';
    const phoneInfo = normalizeTurkishPhone(rawPhone);
    const address = row.address || row.adres || '';
    return {
      place_id: row.place_id || '',
      name: (row.name || row.klinik_adi || row.title || '').trim(),
      district: row.district || row.ilce || detectDistrict(address, 'İstanbul'),
      address,
      phone: phoneInfo.formatted || rawPhone,
      whatsapp_number: row.whatsapp_number || row.whatsapp || phoneInfo.whatsappDigits || '',
      email: (row.email || row.eposta || '').trim(),
      website_url: (row.website_url || row.website || '').trim(),
      rating: row.rating ? Number(row.rating) : null,
      review_count: row.review_count ? Number(row.review_count) : 0,
      categories: row.categories || 'Veteriner Kliniği',
      opening_hours: row.opening_hours || '',
      reviews: Array.isArray(row.reviews) ? row.reviews : [],
      google_maps_url: row.google_maps_url || row.maps_url || '',
      source: 'csv_json_import'
    };
  }).filter((c) => c.name);

  return filterClinicsWithoutWebsite(mapped);
}

/**
 * Main entry point to collect Istanbul veterinary clinics without a website.
 */
export async function collectIstanbulVets({
  districts = ['Kadıköy', 'Beşiktaş', 'Şişli'],
  provider = 'auto',
  maxPerDistrict = 15,
  onProgress = () => {}
} = {}) {
  const cfg = getConfig();
  const validDistricts = districts.length
    ? districts.filter((d) => ISTANBUL_DISTRICTS.includes(d))
    : ['Kadıköy'];

  const chosenProvider =
    provider === 'auto'
      ? cfg.googlePlacesApiKey
        ? 'places_api'
        : 'playwright'
      : provider;

  if (chosenProvider === 'places_api') {
    return collectViaGooglePlaces({
      apiKey: cfg.googlePlacesApiKey,
      districts: validDistricts,
      maxPerDistrict,
      onProgress
    });
  }

  return collectViaPlaywright({
    districts: validDistricts,
    maxPerDistrict,
    browserExecutablePath: cfg.browserExecutablePath,
    onProgress
  });
}
