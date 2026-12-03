import { Injectable, inject, signal } from '@angular/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { LocalDbService } from './local-db.service';
import { AuthTenantService } from './auth-tenant.service';
import { MockMydataEngine } from './mock-mydata.engine';
import { AadeSerializerService } from './aade-serializer.service';

export interface MyDataResponse {
  success: boolean;
  mark?: string;
  uid?: string;
  qrUrl?: string;
  providerSignature?: string;
  transmissionChannel?: 'DIRECT_MYDATA' | 'PROVIDER_YPAHES';
  error?: string;
  raw?: string;
}

export interface CancelInvoiceResult {
  success: boolean;
  cancellationMark?: string;
  errors?: string[];
  rawResponse?: string;
}

export type FiscalEnvironment = 'production' | 'dev' | 'mock';
export type TransmissionChannel = 'DIRECT_MYDATA' | 'PROVIDER_YPAHES';
export type ProviderVendor = 'OXYGEN' | 'IMPACT' | 'EPSILON' | 'SOFTONE' | 'CUSTOM';

@Injectable({ providedIn: 'root' })
export class MyDataService {
  private readonly http = inject(HttpClient);
  private readonly db = inject(LocalDbService);
  private readonly auth = inject(AuthTenantService);
  private readonly mockEngine = inject(MockMydataEngine);
  private readonly aadeSerializer = inject(AadeSerializerService);

  private readonly workerBaseUrl = 'https://gsis-lookup.bbmseries.workers.dev';
  private readonly workerUrl = `${this.workerBaseUrl}/send-invoice`;
  private readonly providerWorkerUrl = `${this.workerBaseUrl}/api/provider/transmit`;

  private readonly ENV_KEY = 'maranth_fiscal_env';

  private readStoredEnv(): FiscalEnvironment {
    try {
      const saved = localStorage.getItem(this.ENV_KEY);
      if (saved === 'production' || saved === 'dev' || saved === 'mock') {
        return saved;
      }
    } catch {}
    return 'dev';
  }

  public readonly currentEnvironment = signal<FiscalEnvironment>(this.readStoredEnv());

  constructor() {
    void this.loadTenantEnvironment();
  }

  public async setEnvironment(env: FiscalEnvironment): Promise<void> {
    this.currentEnvironment.set(env);
    try {
      localStorage.setItem(this.ENV_KEY, env);
    } catch {}

    const tenantId = this.auth.currentTenantId() || 'tenant_minimarket';
    await this.db.saveSettingsForTenant(tenantId, {
      fiscalEnvironment: env,
      isProduction: env === 'production',
    });

    const all = await this.db.settings.toArray();
    for (const rec of all) {
      if (rec?.id) {
        await this.db.settings.update(rec.id, {
          fiscalEnvironment: env,
          isProduction: env === 'production',
        });
      }
    }
  }

  public async loadTenantEnvironment(): Promise<void> {
    try {
      const saved = localStorage.getItem(this.ENV_KEY);
      if (saved === 'production' || saved === 'dev' || saved === 'mock') {
        this.currentEnvironment.set(saved);
        return;
      }
    } catch {}

    const tenantId = this.auth.currentTenantId() || 'tenant_minimarket';
    let settings = await this.db.getSettings(tenantId);

    if (!settings) {
      const all = await this.db.settings.toArray();
      const afm = this.auth.currentTenantAfm();
      settings = (afm ? all.find((s: any) => s.afm === afm) : null) || all[0];
    }

    if (settings?.fiscalEnvironment || typeof settings?.isProduction === 'boolean') {
      const env: FiscalEnvironment =
        settings.fiscalEnvironment === 'production' || settings.isProduction
          ? 'production'
          : settings.fiscalEnvironment === 'mock'
            ? 'mock'
            : 'dev';

      this.currentEnvironment.set(env);
      try {
        localStorage.setItem(this.ENV_KEY, env);
      } catch {}
    }
  }

  /**
   * Resolves whether this document should go via Certified Provider (ΥΠΑΗΕΣ) or Direct AADE myDATA.
   * Note: EU Intra-Community (1.2) can stay on DIRECT_MYDATA if desired, while domestic 1.1/2.1 use Provider.
   */
  private resolveTransmissionChannel(invoice: any, settings: any): TransmissionChannel {
    const configured =
      settings?.transmissionChannel ||
      settings?.fiscalMode ||
      invoice?.transmissionChannel ||
      invoice?.fiscalMode ||
      'DIRECT_MYDATA';

    if (configured !== 'PROVIDER_YPAHES') {
      return 'DIRECT_MYDATA';
    }

    const invType = String(invoice?.invoiceType || '').trim();
    if (invType === '1.2' && settings?.keepEuDirectMyData) {
      return 'DIRECT_MYDATA';
    }

    return 'PROVIDER_YPAHES';
  }

  /**
   * Transmits any invoice or transport document (1.1, 2.1, 1.2, 9.1, 9.2, 9.3, 11.1, 11.2)
   * either via Certified Provider (ΥΠΑΗΕΣ) or directly to AADE myDATA.
   */
  public async transmitInvoice(invoice: any): Promise<MyDataResponse> {
    const tenantId = invoice?.tenantId || this.auth.currentTenantId() || 'tenant_minimarket';
    const settings = await this.db.getSettings(tenantId);

    const fiscalEnv: FiscalEnvironment =
      settings?.fiscalEnvironment === 'production' || settings?.isProduction
        ? 'production'
        : settings?.fiscalEnvironment === 'mock' || this.currentEnvironment() === 'mock'
          ? 'mock'
          : 'dev';

    this.currentEnvironment.set(fiscalEnv);
    const channel = this.resolveTransmissionChannel(invoice, settings);

    // 0. OFFLINE SIMULATION MODE (mock) — Local Dexie persistence only, zero network calls
    if (fiscalEnv === 'mock') {
      const mockMark = `40000${Date.now().toString().slice(-10)}`;
      const mockUid =
        channel === 'PROVIDER_YPAHES'
          ? `PROV-MOCK-${crypto.randomUUID().replace(/-/g, '').substring(0, 12).toUpperCase()}`
          : `MOCK-${crypto.randomUUID().replace(/-/g, '').substring(0, 16).toUpperCase()}`;
      const mockQrUrl = `https://mydataapidev.aade.gr/TimologioQR/QRInfo?q=${mockMark}`;
      const mockSignature =
        channel === 'PROVIDER_YPAHES'
          ? `SIG-${settings?.providerVendor || 'YPAHES'}-${Date.now().toString(36).toUpperCase()}`
          : undefined;

      if (invoice?.id) {
        await this.db.markInvoiceAsTransmitted(invoice.id, {
          mark: mockMark,
          uid: mockUid,
          qrUrl: mockQrUrl,
        });
      }

      return {
        success: true,
        mark: mockMark,
        uid: mockUid,
        qrUrl: mockQrUrl,
        providerSignature: mockSignature,
        transmissionChannel: channel,
        raw: `<ResponseDoc><response><statusCode>Success</statusCode><invoiceMark>${mockMark}</invoiceMark><invoiceUid>${mockUid}</invoiceUid></response></ResponseDoc>`,
      };
    }

    const isProd = fiscalEnv === 'production';
    let issuerAfm = settings?.afm ? String(settings.afm).replace(/\D/g, '').trim() : '';

    if (!isProd) {
      issuerAfm = issuerAfm || '067424104';
    }

    if (!issuerAfm) {
      throw new Error(`Δεν έχει ρυθμιστεί Α.Φ.Μ. εκδότη για το tenant: ${tenantId}. Ελέγξτε τις Ρυθμίσεις.`);
    }

    // 1. CERTIFIED PROVIDER (ΥΠΑΗΕΣ) CHANNEL
    if (channel === 'PROVIDER_YPAHES') {
      return this.transmitViaProvider(invoice, issuerAfm, tenantId, fiscalEnv, settings);
    }

    // 2. DIRECT AADE myDATA CHANNEL
    const userId = (settings?.aadeUserId || '').trim();
    const subKey = (settings?.aadeSubscriptionKey || '').trim();

    if (isProd && (!userId || !subKey)) {
      throw new Error(`Λείπουν τα παραγωγικά διαπιστευτήρια myDATA (User ID ή Subscription Key) για το tenant: ${tenantId}.`);
    }

    const xmlPayload = this.aadeSerializer.serializeToXml(invoice, issuerAfm, settings);
    if (!xmlPayload || !xmlPayload.trim()) {
      throw new Error('Αποτυχία δημιουργίας XML παραστατικού (κενό payload).');
    }

    const envelope = {
      userId,
      subscriptionKey: subKey,
      environment: fiscalEnv,
      xml: xmlPayload,
    };

    const headers = new HttpHeaders({
      'Content-Type': 'application/json',
      'x-tenant-id': tenantId,
      'x-fiscal-env': fiscalEnv,
      ...(userId ? { 'aade-user-id': userId } : {}),
      ...(subKey ? { 'ocp-apim-subscription-key': subKey } : {}),
    });

    try {
      const res = await firstValueFrom(
        this.http.post<any>(this.workerUrl, envelope, { headers })
      );

      let parsedMark = res.mark ? String(res.mark).trim() : undefined;
      let parsedUid = res.uid || res.invoiceUid;
      let parsedQrUrl = res.qrUrl;
      let isSuccess = Boolean(res.success && parsedMark);
      let errorMessage = res.error;

      const rawXml = res.raw || res.rawXmlResponse;
      if (rawXml) {
        try {
          const parser = new DOMParser();
          const xmlDoc = parser.parseFromString(rawXml, 'application/xml');
          const statusCode = xmlDoc.querySelector('statusCode')?.textContent?.trim();

          if (statusCode === 'Success') {
            isSuccess = true;
            parsedMark = xmlDoc.querySelector('invoiceMark, mark')?.textContent?.trim() || parsedMark;
            parsedUid = xmlDoc.querySelector('invoiceUid, uid')?.textContent?.trim() || parsedUid;
            parsedQrUrl = xmlDoc.querySelector('qrUrl')?.textContent?.trim() || parsedQrUrl;
            errorMessage = undefined;
          } else {
            isSuccess = false;
            const errNodes = Array.from(xmlDoc.querySelectorAll('errors > error'));
            const errMsgs = errNodes.map(e => {
              const code = e.querySelector('code')?.textContent?.trim() || '';
              const msg = e.querySelector('message')?.textContent?.trim() || '';
              return `${code ? `[${code}] ` : ''}${msg}`.trim();
            });
            errorMessage = errMsgs.join(' | ') || res.error || 'Απόρριψη myDATA χωρίς συγκεκριμένο μήνυμα σφάλματος.';
          }
        } catch (xmlErr) {
          console.warn('[MyDataService] XML parser error on raw AADE response:', xmlErr);
        }
      }

      if (parsedMark && !parsedQrUrl) {
        const qrBase = isProd
          ? 'https://mydatapi.aade.gr/TimologioQR/QRInfo'
          : 'https://mydataapidev.aade.gr/TimologioQR/QRInfo';
        parsedQrUrl = `${qrBase}?q=${parsedMark}`;
      }

      const finalResponse: MyDataResponse = {
        success: isSuccess,
        mark: parsedMark,
        uid: parsedUid,
        qrUrl: parsedQrUrl,
        providerSignature: res.providerSignature,
        transmissionChannel: 'DIRECT_MYDATA',
        error: errorMessage,
        raw: rawXml,
      };

      if (finalResponse.success && finalResponse.mark && invoice?.id) {
        await this.db.markInvoiceAsTransmitted(invoice.id, {
          mark: finalResponse.mark,
          uid: finalResponse.uid || '',
          qrUrl: finalResponse.qrUrl,
        });
      }

      return finalResponse;
    } catch (httpErr: any) {
      console.error('❌ [myDATA] HTTP Transmission Error:', httpErr);
      const networkMsg = httpErr?.error?.error || httpErr?.message || 'Αποτυχία επικοινωνίας με την υπηρεσία myDATA.';
      return {
        success: false,
        transmissionChannel: 'DIRECT_MYDATA',
        error: networkMsg,
      };
    }
  }

  /**
   * Routes an invoice through the Cloudflare Worker Provider Adapter (ΥΠΑΗΕΣ).
   * Sends both normalized invoice JSON and AADE XML so any Greek provider adapter can map it.
   */
  private async transmitViaProvider(
    invoice: any,
    issuerAfm: string,
    tenantId: string,
    fiscalEnv: FiscalEnvironment,
    settings: any
  ): Promise<MyDataResponse> {
    const providerVendor: ProviderVendor = settings?.providerVendor || 'OXYGEN';
    const providerApiKey = (settings?.providerApiKey || '').trim();
    const providerApiSecret = (settings?.providerApiSecret || '').trim();
    const providerEndpointUrl = (settings?.providerEndpointUrl || '').trim();

    if (!providerApiKey) {
      return {
        success: false,
        transmissionChannel: 'PROVIDER_YPAHES',
        error: 'Λείπει το API Key / Token του Παρόχου (ΥΠΑΗΕΣ). Ελέγξτε τις Ρυθμίσεις.',
      };
    }

    // Generate standard AADE XML as fallback/reference payload for XML-based providers
    let xmlPayload = '';
    try {
      xmlPayload = this.aadeSerializer.serializeToXml(invoice, issuerAfm, settings);
    } catch {}

    const envelope = {
      action: 'IssueProviderInvoice',
      tenantId,
      invoice,
      xml: xmlPayload,
      providerConfig: {
        vendor: providerVendor,
        environment: fiscalEnv,
        apiKey: providerApiKey,
        clientId: providerApiSecret,
        endpointUrl: providerEndpointUrl,
      },
    };

    const headers = new HttpHeaders({
      'Content-Type': 'application/json',
      'x-tenant-id': tenantId,
      'x-fiscal-env': fiscalEnv,
    });

    try {
      const res = await firstValueFrom(
        this.http.post<any>(this.providerWorkerUrl, envelope, { headers })
      );

      const mark = res?.mark ? String(res.mark).trim() : undefined;
      const uid = res?.uid ? String(res.uid).trim() : undefined;
      const qrUrl = res?.qrUrl ? String(res.qrUrl).trim() : undefined;
      const providerSignature = res?.providerSignature ? String(res.providerSignature).trim() : undefined;
      const isSuccess = Boolean(res?.success && (mark || uid));

      if (isSuccess && invoice?.id) {
        await this.db.markInvoiceAsTransmitted(invoice.id, {
          mark: mark || '',
          uid: uid || '',
          qrUrl,
        });
      }

      return {
        success: isSuccess,
        mark,
        uid,
        qrUrl,
        providerSignature,
        transmissionChannel: 'PROVIDER_YPAHES',
        error: isSuccess ? undefined : (res?.error || `Απόρριψη από Πάροχο (${providerVendor}).`),
        raw: typeof res?.raw === 'string' ? res.raw : JSON.stringify(res || {}),
      };
    } catch (httpErr: any) {
      console.error(`❌ [Provider ${providerVendor}] HTTP Transmission Error:`, httpErr);
      return {
        success: false,
        transmissionChannel: 'PROVIDER_YPAHES',
        error: httpErr?.error?.error || httpErr?.message || `Αποτυχία επικοινωνίας με τον Πάροχο (${providerVendor}).`,
      };
    }
  }

  /**
   * Cancels a previously submitted invoice using its MARK (or Provider UID).
   */
  public async cancelInvoice(
    invoiceOrMark: any,
    tenantSettings?: any
  ): Promise<CancelInvoiceResult> {
    const isObj = typeof invoiceOrMark === 'object' && invoiceOrMark !== null;
    const mark = isObj ? invoiceOrMark?.mark : invoiceOrMark;
    const uid = isObj ? invoiceOrMark?.uid : undefined;

    if (!mark && !uid) {
      throw new Error('Δεν βρέθηκε MARK ή UID στο επιλεγμένο παραστατικό.');
    }

    const cleanMark = String(mark || '').trim();

    if (cleanMark && this.mockEngine.isSimulatedMark(cleanMark)) {
      const sim = await this.mockEngine.simulateCancelInvoice(cleanMark);
      return {
        success: true,
        cancellationMark: sim.cancellationMark,
      };
    }

    const tenantId = this.auth.currentTenantId() || 'tenant_minimarket';
    const settings = tenantSettings || (await this.db.getSettings(tenantId));

    const fiscalEnv: FiscalEnvironment =
      settings?.fiscalEnvironment === 'production' || settings?.isProduction
        ? 'production'
        : settings?.fiscalEnvironment === 'mock' || this.currentEnvironment() === 'mock'
          ? 'mock'
          : 'dev';

    if (fiscalEnv === 'mock') {
      return {
        success: true,
        cancellationMark: `90000${Date.now().toString().slice(-10)}`,
      };
    }

    const channel = this.resolveTransmissionChannel(isObj ? invoiceOrMark : {}, settings);

    // 1. CERTIFIED PROVIDER (ΥΠΑΗΕΣ) CANCELLATION
    if (channel === 'PROVIDER_YPAHES') {
      try {
        const res: any = await firstValueFrom(
          this.http.post(
            this.providerWorkerUrl,
            {
              action: 'CancelProviderInvoice',
              tenantId,
              mark: mark ? String(mark).trim() : '',
              uid: uid ? String(uid).trim() : '',
              providerConfig: {
                vendor: settings?.providerVendor || 'OXYGEN',
                environment: fiscalEnv,
                apiKey: (settings?.providerApiKey || '').trim(),
                clientId: (settings?.providerApiSecret || '').trim(),
                endpointUrl: (settings?.providerEndpointUrl || '').trim(),
              },
            },
            {
              headers: new HttpHeaders({
                'Content-Type': 'application/json',
                'x-tenant-id': tenantId,
                'x-fiscal-env': fiscalEnv,
              }),
            }
          )
        );

        if (res?.success) {
          return {
            success: true,
            cancellationMark: res.cancellationMark || `CANCELLED-${mark || uid}`,
          };
        }
        return {
          success: false,
          errors: [res?.error || 'Απόρριψη ακύρωσης από τον Πάροχο (ΥΠΑΗΕΣ).'],
        };
      } catch (err: any) {
        return {
          success: false,
          errors: [err?.error?.error || err?.message || 'Αποτυχία δικτύου κατά την ακύρωση στον Πάροχο.'],
        };
      }
    }

    // 2. DIRECT AADE myDATA CANCELLATION
    const isProd = fiscalEnv === 'production';
    const userId = (settings?.aadeUserId || '').trim();
    const subscriptionKey = (settings?.aadeSubscriptionKey || '').trim();

    if (isProd && (!userId || !subscriptionKey)) {
      return {
        success: false,
        errors: ['Λείπουν τα παραγωγικά διαπιστευτήρια myDATA για την ακύρωση παραστατικού.'],
      };
    }

    const baseUrl = isProd
      ? 'https://mydatapi.aade.gr/myDATA'
      : 'https://mydataapidev.aade.gr';

    const targetEndpoint = `${baseUrl}/CancelInvoice?mark=${encodeURIComponent(mark.trim())}`;

    const envelope = {
      action: 'CancelInvoice',
      userId,
      subscriptionKey,
      environment: fiscalEnv,
      targetEndpoint,
      method: 'POST',
      mark: mark.trim(),
      xml: '',
    };

    try {
      const res: any = await firstValueFrom(
        this.http.post(this.workerUrl, envelope, {
          headers: {
            'Content-Type': 'application/json',
            'x-tenant-id': tenantId,
            'x-fiscal-env': fiscalEnv,
            ...(userId ? { 'aade-user-id': userId } : {}),
            ...(subscriptionKey ? { 'ocp-apim-subscription-key': subscriptionKey } : {}),
          },
        })
      );

      const responseXml = res.raw || '';
      const parser = new DOMParser();
      const doc = parser.parseFromString(responseXml, 'application/xml');

      const statusCode = doc.querySelector('statusCode')?.textContent?.trim();
      const cancellationMark = doc.querySelector('cancellationMark')?.textContent?.trim();

      if (statusCode === 'Success' && cancellationMark) {
        return {
          success: true,
          cancellationMark,
        };
      }

      const errorNodes = Array.from(doc.querySelectorAll('errors > error'));
      const errorCodes = errorNodes.map(e => e.querySelector('code')?.textContent?.trim() || '');
      const errors = errorNodes.map(e => {
        const code = e.querySelector('code')?.textContent?.trim() || '';
        const msg = e.querySelector('message')?.textContent?.trim() || '';
        return `${code ? `[${code}] ` : ''}${msg}`.trim();
      });

      if (errorCodes.includes('251')) {
        return {
          success: true,
          cancellationMark: cancellationMark || `SYNCED-${mark.trim()}`,
        };
      }

      return {
        success: false,
        errors: errors.length ? errors : [res.error || 'Απόρριψη ακύρωσης από την ΑΑΔΕ.'],
        rawResponse: responseXml,
      };
    } catch (err: any) {
      console.error('CancelInvoice HTTP Error:', err);
      return {
        success: false,
        errors: [err?.error?.error || err?.message || 'Αποτυχία δικτύου κατά την κλήση ακύρωσης.'],
      };
    }
  }
}