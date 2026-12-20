import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import logger from '../utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_LOCALE = 'en' as const;
export const SUPPORTED_LOCALES = ['en', 'es', 'fr'] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

const SUPPORTED_LOCALE_SET = new Set<string>(SUPPORTED_LOCALES);

/**
 * Normalizes and validates a locale string (e.g. "es-MX", "fr_CA", "EN") to a
 * supported base language code, falling back deterministically to DEFAULT_LOCALE.
 */
export function normalizeLocale(locale?: string | null): SupportedLocale {
  if (!locale || typeof locale !== 'string') {
    return DEFAULT_LOCALE;
  }

  const trimmed = locale.trim();
  if (!trimmed) {
    return DEFAULT_LOCALE;
  }

  // Reject path-traversal or non-BCP47 characters before parsing
  if (!/^[a-zA-Z]{2,3}(?:[-_][a-zA-Z0-9]{2,8})*$/.test(trimmed)) {
    return DEFAULT_LOCALE;
  }

  const baseLanguage = trimmed.replace(/_/g, '-').split('-')[0].toLowerCase();
  if (SUPPORTED_LOCALE_SET.has(baseLanguage)) {
    return baseLanguage as SupportedLocale;
  }

  return DEFAULT_LOCALE;
}

/**
 * Resolves the effective locale from recipient preference, organization default,
 * and finally the centralized DEFAULT_LOCALE.
 */
export function resolveLocale(
  preferredLocale?: string | null,
  organizationLocale?: string | null
): SupportedLocale {
  if (preferredLocale && typeof preferredLocale === 'string') {
    const trimmed = preferredLocale.trim();
    if (/^[a-zA-Z]{2,3}(?:[-_][a-zA-Z0-9]{2,8})*$/.test(trimmed)) {
      const base = trimmed.replace(/_/g, '-').split('-')[0].toLowerCase();
      if (SUPPORTED_LOCALE_SET.has(base)) {
        return base as SupportedLocale;
      }
    }
  }

  return normalizeLocale(organizationLocale);
}

export interface TemplateData {
  employeeFirstName: string;
  employeeLastName: string;
  amount: string;
  currency: string;
  transactionHash: string;
  transactionUrl: string;
  paymentDate: string;
  organizationName: string;
  locale?: string;
}

export interface DigestEventItem {
  summary: string;
  resourceName?: string;
  resourceUrl?: string;
  eventType?: string;
  occurredAt?: string;
}

export interface DigestTemplateData {
  recipientName: string;
  organizationName: string;
  category: string;
  totalEvents: number;
  eventTypeCounts: Record<string, number>;
  items: DigestEventItem[];
  omittedCount?: number;
  windowStart: string;
  windowEnd: string;
  actionUrl?: string;
  locale?: string;
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  locale: SupportedLocale;
}

const LOCALIZED_STRINGS: Record<
  SupportedLocale,
  {
    paymentSubject: (amount: string, currency: string) => string;
    paymentTitle: string;
    digestSubject: (categoryLabel: string, totalEvents: number) => string;
    digestTitle: (categoryLabel: string) => string;
    viewAllLink: string;
    andMoreItems: (count: number) => string;
    noEventBreakdown: string;
    categories: Record<string, string>;
  }
> = {
  en: {
    paymentSubject: (amount, currency) => `Payment Received - ${amount} ${currency}`,
    paymentTitle: 'Payment Received',
    digestSubject: (categoryLabel, totalEvents) =>
      `${categoryLabel} Digest (${totalEvents} notification${totalEvents === 1 ? '' : 's'})`,
    digestTitle: (categoryLabel) => `${categoryLabel} Notification Digest`,
    viewAllLink: 'View in PayD',
    andMoreItems: (count) => `...and ${count} more notification${count === 1 ? '' : 's'}`,
    noEventBreakdown: 'General notifications',
    categories: {
      payment: 'Payment',
      payroll: 'Payroll',
      workflow: 'Workflow',
      report: 'Report',
      general: 'Activity',
    },
  },
  es: {
    paymentSubject: (amount, currency) => `Pago recibido - ${amount} ${currency}`,
    paymentTitle: 'Pago recibido',
    digestSubject: (categoryLabel, totalEvents) =>
      `Resumen de ${categoryLabel} (${totalEvents} notificación${totalEvents === 1 ? '' : 'es'})`,
    digestTitle: (categoryLabel) => `Resumen de notificaciones de ${categoryLabel}`,
    viewAllLink: 'Ver en PayD',
    andMoreItems: (count) => `...y ${count} notificación${count === 1 ? '' : 'es'} más`,
    noEventBreakdown: 'Notificaciones generales',
    categories: {
      payment: 'Pagos',
      payroll: 'Nómina',
      workflow: 'Flujo de trabajo',
      report: 'Informes',
      general: 'Actividad',
    },
  },
  fr: {
    paymentSubject: (amount, currency) => `Paiement reçu - ${amount} ${currency}`,
    paymentTitle: 'Paiement reçu',
    digestSubject: (categoryLabel, totalEvents) =>
      `Résumé ${categoryLabel} (${totalEvents} notification${totalEvents === 1 ? '' : 's'})`,
    digestTitle: (categoryLabel) => `Résumé des notifications — ${categoryLabel}`,
    viewAllLink: 'Voir dans PayD',
    andMoreItems: (count) => `...et ${count} autre${count === 1 ? '' : 's'} notification${count === 1 ? '' : 's'}`,
    noEventBreakdown: 'Notifications générales',
    categories: {
      payment: 'Paiements',
      payroll: 'Paie',
      workflow: 'Workflow',
      report: 'Rapports',
      general: 'Activité',
    },
  },
};

function getLocaleStrings(locale: SupportedLocale) {
  return LOCALIZED_STRINGS[locale] ?? LOCALIZED_STRINGS[DEFAULT_LOCALE];
}

export class TemplateRenderer {
  private templatesDir: string;

  constructor(templatesDir?: string) {
    this.templatesDir =
      templatesDir || path.join(__dirname, '..', 'templates', 'notifications');
  }

  /**
   * Renders both HTML and plain-text versions plus localized subject from the
   * same template data and normalized locale.
   */
  renderEmail(templateName: string, data: TemplateData): RenderedEmail {
    const resolvedLocale = normalizeLocale(data.locale);
    const normalizedData: TemplateData = { ...data, locale: resolvedLocale };
    const strings = getLocaleStrings(resolvedLocale);

    return {
      subject: strings.paymentSubject(data.amount, data.currency),
      html: this.renderHtml(templateName, normalizedData),
      text: this.renderText(templateName, normalizedData),
      locale: resolvedLocale,
    };
  }

  /**
   * Renders both HTML and plain-text versions plus localized subject for a
   * notification digest batch (#2032 + #2034).
   */
  renderDigestEmail(data: DigestTemplateData): RenderedEmail {
    const resolvedLocale = normalizeLocale(data.locale);
    const strings = getLocaleStrings(resolvedLocale);
    const categoryKey = data.category.toLowerCase();
    const categoryLabel =
      strings.categories[categoryKey] ??
      LOCALIZED_STRINGS[DEFAULT_LOCALE].categories[categoryKey] ??
      data.category;

    const digestTitle = strings.digestTitle(categoryLabel);
    const subject = strings.digestSubject(categoryLabel, data.totalEvents);
    const windowRange = `${this.formatDate(data.windowStart, resolvedLocale)} – ${this.formatDate(data.windowEnd, resolvedLocale)}`;

    const countEntries = Object.entries(data.eventTypeCounts);
    const eventTypeCountsHtml =
      countEntries.length > 0
        ? `<ul>${countEntries
            .map(
              ([type, count]) =>
                `<li><strong>${this.escapeHtml(type)}:</strong> ${count}</li>`
            )
            .join('')}</ul>`
        : `<p>${this.escapeHtml(strings.noEventBreakdown)}: ${data.totalEvents}</p>`;

    const eventTypeCountsText =
      countEntries.length > 0
        ? countEntries.map(([type, count]) => `- ${type}: ${count}`).join('\n')
        : `- ${strings.noEventBreakdown}: ${data.totalEvents}`;

    const itemLinesHtml = data.items.map((item) => {
      const label = item.resourceName
        ? `<strong>${this.escapeHtml(item.resourceName)}</strong> — ${this.escapeHtml(item.summary)}`
        : this.escapeHtml(item.summary);
      const link = item.resourceUrl
        ? ` (<a href="${this.escapeHtml(item.resourceUrl)}">${this.escapeHtml(strings.viewAllLink)}</a>)`
        : '';
      return `<li>${label}${link}</li>`;
    });

    if (data.omittedCount && data.omittedCount > 0) {
      itemLinesHtml.push(`<li><em>${this.escapeHtml(strings.andMoreItems(data.omittedCount))}</em></li>`);
    }

    const itemsHtml = itemLinesHtml.length > 0 ? `<ul>${itemLinesHtml.join('')}</ul>` : '';

    const itemLinesText = data.items.map((item) => {
      const prefix = item.resourceName ? `${item.resourceName} — ${item.summary}` : item.summary;
      return item.resourceUrl ? `- ${prefix}\n  ${item.resourceUrl}` : `- ${prefix}`;
    });
    if (data.omittedCount && data.omittedCount > 0) {
      itemLinesText.push(`- ${strings.andMoreItems(data.omittedCount)}`);
    }
    const itemsText = itemLinesText.join('\n');

    const actionLinkHtml = data.actionUrl
      ? `<p><a href="${this.escapeHtml(data.actionUrl)}" class="cta">${this.escapeHtml(strings.viewAllLink)}</a></p>`
      : '';
    const actionLinkText = data.actionUrl
      ? `${strings.viewAllLink}:\n${data.actionUrl}`
      : '';

    const replacementsHtml: Record<string, string> = {
      digestTitle: this.escapeHtml(digestTitle),
      organizationName: this.escapeHtml(data.organizationName),
      windowRange: this.escapeHtml(windowRange),
      recipientName: this.escapeHtml(data.recipientName),
      totalEvents: String(data.totalEvents),
      categoryLabel: this.escapeHtml(categoryLabel),
      eventTypeCountsHtml,
      itemsHtml,
      actionLinkHtml,
    };

    const replacementsText: Record<string, string> = {
      digestTitle,
      organizationName: data.organizationName,
      windowRange,
      recipientName: data.recipientName,
      totalEvents: String(data.totalEvents),
      categoryLabel,
      eventTypeCountsText,
      itemsText,
      actionLinkText,
    };

    let html: string;
    try {
      const template = this.loadTemplate('digest-notification', 'html', resolvedLocale);
      html = this.interpolate(template, replacementsHtml);
    } catch (error) {
      logger.error('Digest HTML template rendering failed, using fallback', {
        locale: resolvedLocale,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      html = `<!DOCTYPE html><html lang="${resolvedLocale}"><head><meta charset="UTF-8"><title>${replacementsHtml.digestTitle}</title></head><body><h1>${replacementsHtml.digestTitle}</h1><p>${replacementsHtml.recipientName}, ${replacementsHtml.totalEvents} notifications (${replacementsHtml.categoryLabel}).</p>${eventTypeCountsHtml}${itemsHtml}${actionLinkHtml}</body></html>`;
    }

    let text: string;
    try {
      const template = this.loadTemplate('digest-notification', 'txt', resolvedLocale);
      text = this.interpolate(template, replacementsText).trim();
    } catch (error) {
      logger.error('Digest text template rendering failed, using fallback', {
        locale: resolvedLocale,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      text = [
        digestTitle,
        `${data.organizationName} | ${windowRange}`,
        '',
        `${data.totalEvents} notifications (${categoryLabel})`,
        '',
        eventTypeCountsText,
        '',
        itemsText,
        actionLinkText ? `\n${actionLinkText}` : '',
      ]
        .join('\n')
        .trim();
    }

    return {
      subject,
      html,
      text,
      locale: resolvedLocale,
    };
  }

  renderHtml(templateName: string, data: TemplateData): string {
    const resolvedLocale = normalizeLocale(data.locale);
    const normalizedData: TemplateData = { ...data, locale: resolvedLocale };

    try {
      const template = this.loadTemplate(templateName, 'html', resolvedLocale);
      return this.render(template, normalizedData, true);
    } catch (error) {
      logger.error('HTML template rendering failed, falling back to default HTML', {
        templateName,
        locale: resolvedLocale,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      return this.renderFallbackHtml(normalizedData);
    }
  }

  renderText(templateName: string, data: TemplateData): string {
    const resolvedLocale = normalizeLocale(data.locale);
    const normalizedData: TemplateData = { ...data, locale: resolvedLocale };

    try {
      const template = this.loadTemplate(templateName, 'txt', resolvedLocale);
      return this.render(template, normalizedData, false);
    } catch (error) {
      logger.error('Text template rendering failed, using fallback', {
        templateName,
        locale: resolvedLocale,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      return this.renderFallbackText(normalizedData);
    }
  }

  private loadTemplate(
    templateName: string,
    extension: 'html' | 'txt',
    locale: SupportedLocale
  ): string {
    // Sanitize templateName to prevent path traversal
    const safeTemplateName = path.basename(templateName);

    // Try locale-specific template first
    const localeTemplatePath = path.join(
      this.templatesDir,
      `${safeTemplateName}.${locale}.${extension}`
    );

    if (fs.existsSync(localeTemplatePath)) {
      return fs.readFileSync(localeTemplatePath, 'utf-8');
    }

    // Fall back to centralized DEFAULT_LOCALE
    if (locale !== DEFAULT_LOCALE) {
      const defaultTemplatePath = path.join(
        this.templatesDir,
        `${safeTemplateName}.${DEFAULT_LOCALE}.${extension}`
      );

      if (fs.existsSync(defaultTemplatePath)) {
        logger.info('Falling back to default locale template', {
          templateName: safeTemplateName,
          requestedLocale: locale,
          fallbackLocale: DEFAULT_LOCALE,
          extension,
        });
        return fs.readFileSync(defaultTemplatePath, 'utf-8');
      }
    }

    throw new Error(
      `Template not found: ${safeTemplateName}.${locale}.${extension} or ${safeTemplateName}.${DEFAULT_LOCALE}.${extension}`
    );
  }

  private interpolate(template: string, variables: Record<string, string>): string {
    let rendered = template;
    for (const [key, value] of Object.entries(variables)) {
      rendered = rendered.replace(new RegExp(`\\{\\{${key}\\}\\}`, 'g'), () => value);
    }
    return rendered;
  }

  private render(template: string, data: TemplateData, isHtml = false): string {
    const locale = normalizeLocale(data.locale);
    const formatValue = (val: string) => (isHtml ? this.escapeHtml(val) : val);
    const formattedAmount = this.formatCurrency(data.amount, data.currency, locale);
    const formattedDate = this.formatDate(data.paymentDate, locale);

    return this.interpolate(template, {
      employeeFirstName: formatValue(data.employeeFirstName),
      employeeLastName: formatValue(data.employeeLastName),
      amount: formatValue(formattedAmount),
      currency: formatValue(data.currency),
      transactionHash: formatValue(data.transactionHash),
      transactionUrl: formatValue(data.transactionUrl),
      paymentDate: formatValue(formattedDate),
      organizationName: formatValue(data.organizationName),
    });
  }

  private escapeHtml(text: string): string {
    const htmlEscapeMap: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
      '/': '&#x2F;',
    };

    return text.replace(/[&<>"'/]/g, (char) => htmlEscapeMap[char] || char);
  }

  private formatCurrency(
    amount: string,
    currency: string,
    locale: string
  ): string {
    try {
      const numericAmount = parseFloat(amount);

      // Determine decimal places based on currency
      let decimals = 2; // Default for most currencies
      if (currency === 'XLM') {
        decimals = 7;
      } else if (['BTC', 'ETH'].includes(currency)) {
        decimals = 8;
      }

      // Format using Intl.NumberFormat
      const formatter = new Intl.NumberFormat(locale, {
        style: 'decimal',
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      });

      return `${formatter.format(numericAmount)} ${currency}`;
    } catch (error) {
      logger.error('Currency formatting error', {
        amount,
        currency,
        locale,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      return `${amount} ${currency}`;
    }
  }

  private formatDate(dateString: string, locale: string): string {
    try {
      const date = new Date(dateString);

      const formatter = new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZoneName: 'short',
      });

      return formatter.format(date);
    } catch (error) {
      logger.error('Date formatting error', {
        dateString,
        locale,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      return dateString;
    }
  }

  private renderFallbackHtml(data: TemplateData): string {
    const locale = normalizeLocale(data.locale);
    const strings = getLocaleStrings(locale);
    const escapedData = {
      employeeFirstName: this.escapeHtml(data.employeeFirstName),
      employeeLastName: this.escapeHtml(data.employeeLastName),
      amount: this.escapeHtml(this.formatCurrency(data.amount, data.currency, locale)),
      transactionHash: this.escapeHtml(data.transactionHash),
      transactionUrl: this.escapeHtml(data.transactionUrl),
      paymentDate: this.escapeHtml(this.formatDate(data.paymentDate, locale)),
      organizationName: this.escapeHtml(data.organizationName),
    };

    return `
<!DOCTYPE html>
<html lang="${locale}">
<head>
  <meta charset="UTF-8">
  <title>${this.escapeHtml(strings.paymentTitle)}</title>
</head>
<body>
  <h1>${this.escapeHtml(strings.paymentTitle)}</h1>
  <p>Dear ${escapedData.employeeFirstName} ${escapedData.employeeLastName},</p>
  <p>You have received a payment of <strong>${escapedData.amount}</strong>.</p>
  <p><strong>Transaction Details:</strong></p>
  <ul>
    <li>Amount: ${escapedData.amount}</li>
    <li>Date: ${escapedData.paymentDate}</li>
    <li>Transaction Hash: <a href="${escapedData.transactionUrl}">${escapedData.transactionHash}</a></li>
  </ul>
  <p>Best regards,<br>${escapedData.organizationName}</p>
</body>
</html>
    `.trim();
  }

  private renderFallbackText(data: TemplateData): string {
    const locale = normalizeLocale(data.locale);
    const strings = getLocaleStrings(locale);
    const amount = this.formatCurrency(data.amount, data.currency, locale);
    const paymentDate = this.formatDate(data.paymentDate, locale);

    return `
${strings.paymentTitle}

Dear ${data.employeeFirstName} ${data.employeeLastName},

You have received a payment of ${amount}.

Transaction Details:
- Amount: ${amount}
- Date: ${paymentDate}
- Transaction Hash: ${data.transactionHash}
- View on blockchain: ${data.transactionUrl}

Best regards,
${data.organizationName}
    `.trim();
  }
}
