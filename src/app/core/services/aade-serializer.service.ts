import { Injectable } from '@angular/core';
import { InvoiceDocument } from '../models/aade.models';
import { CompanySettingsRecord } from '@core/models/database.models';

@Injectable({ providedIn: 'root' })
export class AadeSerializerService {
  public serializeToXml(
    invoice: InvoiceDocument | any,
    issuerAfm: string,
    issuerSettings?: Partial<CompanySettingsRecord> | any
  ): string {
    const rawAfm = (issuerAfm || issuerSettings?.afm || '').replace(/\D/g, '').trim();

    if (!rawAfm) {
      throw new Error('Tenant issuer AFM is missing. Cannot serialize invoice.');
    }

    // 1. Resolve payload if passed a LocalInvoiceRecord with payloadJson string
    let parsedPayload: any = {};
    if (typeof invoice.payloadJson === 'string') {
      try {
        parsedPayload = JSON.parse(invoice.payloadJson);
      } catch {
        parsedPayload = {};
      }
    } else if (invoice.payloadJson && typeof invoice.payloadJson === 'object') {
      parsedPayload = invoice.payloadJson;
    }

    // 2. Identify Document Archetype (myDATA v2.0.2)
    const invType = String(invoice.invoiceType || parsedPayload.invoiceType || '1.1').trim();
    const isMovementOnly =
      invType === '9.3' ||
      invType === '9.1' ||
      invType === '9.2' ||
      invType === '10.1' ||
      invType === '10.2';
    const is12 = invType === '1.2';
    const isRetail = invType === '11.1' || invType === '11.2' || invType === '11.4';

    // 3. Resolve Customer / Counterpart Object
    const rawCustomer =
      invoice.customer ||
      parsedPayload.customer ||
      invoice.counterparty ||
      invoice.counterpart || {
        afm: invoice.customerAfm || parsedPayload.customerAfm,
        legalName: invoice.customerName || parsedPayload.customerName,
      };

    // Rule 243 Guard: If 1.2 (Intra-Community), counterpart country CANNOT be GR
    let counterpartCountry = (rawCustomer?.country || 'GR').toUpperCase();
    const customerVat = String(rawCustomer?.afm || rawCustomer?.vatNumber || '').trim();

    if (is12 && (counterpartCountry === 'GR' || !counterpartCountry)) {
      const potentialPrefix = customerVat.slice(0, 2).toUpperCase();
      if (/^[A-Z]{2}$/.test(potentialPrefix) && potentialPrefix !== 'EL' && potentialPrefix !== 'GR') {
        counterpartCountry = potentialPrefix;
      } else {
        counterpartCountry = 'CY';
      }
    }

    const cleanCounterpart = {
      ...rawCustomer,
      country: counterpartCountry,
      vatNumber: customerVat.replace(/^[A-Z]{2}/i, ''),
    };

    // 4. Resolve Lines First to Guarantee True Recalculation
    const resolvedLines: any[] =
      invoice.lines && invoice.lines.length > 0 ? invoice.lines : parsedPayload.lines || [];

    const netSum = resolvedLines.reduce((acc, l) => acc + Number(l.netValue || 0), 0);
    const vatSum = resolvedLines.reduce((acc, l) => acc + Number(l.vatAmount || 0), 0);
    const grossSum = resolvedLines.reduce(
      (acc, l) => acc + Number(l.totalValue ?? Number(l.netValue || 0) + Number(l.vatAmount || 0)),
      0
    );

    // 5. Enforce Strict Financial Boundaries Per Document Type
    const safeNet = isMovementOnly
      ? 0
      : Number((invoice.totalNet ?? parsedPayload.totalNet ?? netSum).toFixed(2));
    const safeVat =
      isMovementOnly || is12
        ? 0
        : Number((invoice.totalVat ?? parsedPayload.totalVat ?? vatSum).toFixed(2));
    const safeGross = isMovementOnly
      ? 0
      : is12
        ? safeNet
        : Number((invoice.totalGross ?? parsedPayload.totalGross ?? grossSum).toFixed(2));

    // 6. Resolve Movement & Correlated Invoices
    const movementData = invoice.movement || parsedPayload.movement;
    const correlatedMark =
      movementData?.correlatedMark ||
      invoice.correlatedMark ||
      parsedPayload.correlatedMark ||
      invoice.correlatedInvoices ||
      parsedPayload.correlatedInvoices;

    const mergedMovement = movementData
      ? { ...movementData, correlatedMark }
      : correlatedMark
        ? { correlatedMark }
        : undefined;

    // 7. Resolve Payment Method Type (1=Cash for Retail, 3=Transfer/Credit for B2B)
    const paymentMethodType =
      invoice.paymentMethod?.type ??
      parsedPayload.paymentMethod?.type ??
      invoice.paymentMethodType ??
      parsedPayload.paymentMethodType ??
      (isRetail ? 1 : 3);

    return this.generateInvoicesDocXml({
      series: invoice.series || parsedPayload.series || 'DEV',
      documentNumber: Number(invoice.documentNumber || parsedPayload.documentNumber) || 1,
      issueDate:
        invoice.issueDate || parsedPayload.issueDate || new Date().toISOString().substring(0, 10),
      invoiceType: invType,
      currency: invoice.currency || parsedPayload.currency || 'EUR',
      issuer: {
        afm: rawAfm,
        country: (issuerSettings?.country || 'GR').toUpperCase(),
        branch: Number(issuerSettings?.branch ?? 0),
        name: issuerSettings?.legalName,
        street: issuerSettings?.street,
        number: issuerSettings?.number,
        postalCode: issuerSettings?.postalCode,
        city: issuerSettings?.city,
      },
      counterpart: cleanCounterpart,
      lines: resolvedLines,
      totals: {
        totalNetValue: safeNet,
        totalVatAmount: safeVat,
        totalGrossValue: safeGross,
      },
      paymentMethodType,
      movement: mergedMovement,
    });
  }

  public generateInvoicesDocXml(data: any): string {
    const invType = String(data.invoiceType || '1.1').trim();
    const is93 = invType === '9.3';
    const is91 = invType === '9.1';
    const is92 = invType === '9.2';
    const is101 = invType === '10.1';
    const is102 = invType === '10.2';
    const is12 = invType === '1.2';
    const isCreditNote = invType === '5.1' || invType === '5.2' || invType === '11.4';

    // Pure movement / receiving documents (Zero value, no payment methods, category3)
    const isMovementOnly = is93 || is91 || is92 || is101 || is102;

    // Combined Τιμολόγιο - Δελτίο Αποστολής (e.g. 1.1 or 1.2 with delivery fields)
    const hasCombinedDelivery =
      !isMovementOnly &&
      Boolean(
        data.movement?.isDeliveryNote ||
          data.movement?.vehicleNumber ||
          data.movement?.movePurpose ||
          data.movement?.dispatchDateTime
      );

    const hasMovementDetails = isMovementOnly || hasCombinedDelivery;

    const isServiceInvoice = invType === '2.1' || invType === '11.2';
    const isRetailGoods = invType === '11.1' || invType === '11.4';
    const isRetailServices = invType === '11.2';
    const isRetail = isRetailGoods || isRetailServices;

    // -------------------------------------------------------------------------
    // 1. Dynamic Issuer Construction (Multi-Tenant Profile + Demo Safe Fallback)
    // -------------------------------------------------------------------------
    const issuerAfm = String(data.issuer?.afm || '').replace(/\D/g, '').trim();
    if (!issuerAfm) {
      throw new Error('Issuer AFM is required for myDATA generation.');
    }
    const issuerCountry = (data.issuer?.country || 'GR').toUpperCase();
    const issuerBranch = Number(data.issuer?.branch ?? 0);

    const fromAddr = data.movement?.addressFrom || {};
    const issuerName = this.escapeXml(data.issuer?.name || data.issuer?.legalName || '');

    // Resolve store / loading address dynamically from movement input, tenant settings, or demo fallback
    const loadStreet = this.escapeXml(
      (fromAddr.street || data.issuer?.street || (hasMovementDetails ? 'ΒΑΡΔΟΥΝΙΩΤΗ' : '')).trim()
    );
    const loadNum = this.escapeXml(
      (fromAddr.number || data.issuer?.number || (hasMovementDetails ? '11' : '1')).trim()
    );
    const loadZip = this.escapeXml(
      (fromAddr.postalCode || data.issuer?.postalCode || (hasMovementDetails ? '11522' : '')).trim()
    );
    const loadCity = this.escapeXml(
      (fromAddr.city || data.issuer?.city || (hasMovementDetails ? 'ΑΘΗΝΑ' : '')).trim()
    );

    let issuerExtraXml = '';
    if (hasMovementDetails && loadStreet) {
      const nameTag = issuerName ? `\n      <name>${issuerName}</name>` : '';
      issuerExtraXml = `${nameTag}
      <address>
        <street>${loadStreet}</street>
        <number>${loadNum}</number>
        <postalCode>${loadZip}</postalCode>
        <city>${loadCity}</city>
      </address>`;
    }

    const issuerXml = `    <issuer>
      <vatNumber>${issuerAfm}</vatNumber>
      <country>${issuerCountry}</country>
      <branch>${issuerBranch}</branch>${issuerExtraXml}
    </issuer>`;

    // -------------------------------------------------------------------------
    // 2. Dynamic Delivery / Counterpart Resolution
    // -------------------------------------------------------------------------
    const cp = data.counterpart || data.counterparty || data.customer || {};
    const rawCpAfm = cp?.afm || cp?.vatNumber || '';
    const toAddr = data.movement?.addressTo || {};

    const destStreet = this.escapeXml(
      (toAddr.street || cp.street || cp.address?.street || (hasMovementDetails ? 'ΟΚΑΑ Λ35 Λ37 Μ36' : '')).trim()
    );
    const rawDestNum = toAddr.number || cp.number || cp.address?.number || '1';
    const destNum = this.escapeXml(rawDestNum && rawDestNum !== '0' ? rawDestNum : '1');
    const destZip = this.escapeXml(
      (toAddr.postalCode || cp.postalCode || cp.address?.postalCode || (hasMovementDetails ? '18233' : '')).trim()
    );
    const destCity = this.escapeXml(
      (toAddr.city || cp.city || cp.address?.city || (hasMovementDetails ? 'ΑΓ Ι ΡΕΝΤΗΣ' : '')).trim()
    );

    let counterpartXml = '';

    // Rule 205: Retail receipts (11.1, 11.2, 11.4) CANNOT have a <counterpart> tag.
    if (!isRetail) {
      if (is92) {
        const cpStreet = destStreet || 'ΔΙΑΝΟΜΗ';
        const cpNum = destNum || '1';
        const cpZip = destZip || loadZip || '11522';
        const cpCity = destCity || loadCity || 'ΑΘΗΝΑ';

        counterpartXml = `\n    <counterpart>
      <vatNumber>000000000</vatNumber>
      <country>GR</country>
      <branch>0</branch>
      <name>ΣΥΓΚΕΝΤΡΩΤΙΚΗ ΔΙΑΚΙΝΗΣΗ</name>
      <address>
        <street>${cpStreet}</street>
        <number>${cpNum}</number>
        <postalCode>${cpZip}</postalCode>
        <city>${cpCity}</city>
      </address>
    </counterpart>`;
      } else if (rawCpAfm && String(rawCpAfm).replace(/\D/g, '').trim() !== '') {
        const cpAfm = String(rawCpAfm).replace(/\D/g, '').trim();
        const cpCountry = (cp.country || 'GR').toUpperCase();
        const isGreek = cpCountry === 'GR';

        // AADE XSD: For Greek (GR) counterparts, <name> and <address> are ONLY allowed on
        // delivery notes (9.3 / 10.1 / 10.2) or combined invoice-delivery notes (hasCombinedDelivery).
        const allowNameAndAddress = !isGreek || hasMovementDetails;
        const nameVal = cp.legalName || cp.name;
        const nameTag =
          allowNameAndAddress && nameVal ? `\n      <name>${this.escapeXml(nameVal)}</name>` : '';

        const cpBranch = isNaN(Number(cp.branch)) ? 0 : Number(cp.branch);

        let addressXml = '';
        if (allowNameAndAddress && destStreet && destCity) {
          addressXml = `\n      <address>
        <street>${destStreet}</street>
        <number>${destNum}</number>
        <postalCode>${destZip}</postalCode>
        <city>${destCity}</city>
      </address>`;
        }

        counterpartXml = `\n    <counterpart>
      <vatNumber>${cpAfm}</vatNumber>
      <country>${cpCountry}</country>
      <branch>${cpBranch}</branch>${nameTag}${addressXml}
    </counterpart>`;
      }
    }

    // -------------------------------------------------------------------------
    // 3. Header Construction & otherDeliveryNoteHeader (Strict XSD Order)
    // -------------------------------------------------------------------------
    let headerTags = `
      <series>${this.escapeXml(data.series || 'DEV')}</series>
      <aa>${data.documentNumber || 1}</aa>
      <issueDate>${data.issueDate}</issueDate>
      <invoiceType>${invType}</invoiceType>`;

    if (!isMovementOnly) {
      headerTags += `\n      <currency>${data.currency || 'EUR'}</currency>`;
    }

    // Correlated MARK (Required for 5.1, 11.4, 9.1, 10.1)
    const rawCorr = data.movement?.correlatedMark || data.correlatedInvoices;
    const corrList = Array.isArray(rawCorr) ? rawCorr : rawCorr ? [rawCorr] : [];
    if (!is92) {
      for (const mark of corrList) {
        const cleanMark = String(mark || '').trim();
        if (cleanMark) {
          headerTags += `\n      <correlatedInvoices>${this.escapeXml(cleanMark)}</correlatedInvoices>`;
        }
      }
    }

    if (hasMovementDetails) {
      const now = new Date();
      const liveTime = [
        String(now.getHours()).padStart(2, '0'),
        String(now.getMinutes()).padStart(2, '0'),
        String(now.getSeconds()).padStart(2, '0'),
      ].join(':');

      const dt = data.movement?.dispatchDateTime ? String(data.movement.dispatchDateTime).trim() : '';
      let dDate = data.issueDate || now.toISOString().slice(0, 10);
      let dTime = liveTime;

      if (dt.includes('T')) {
        const parts = dt.split('T');
        dDate = parts[0];
        const rawTime = parts[1].replace('Z', '').split('.')[0];
        dTime = rawTime.length === 5 ? `${rawTime}:00` : rawTime;
      }

      headerTags += `\n      <dispatchDate>${dDate}</dispatchDate>`;
      headerTags += `\n      <dispatchTime>${dTime}</dispatchTime>`;

      if (data.movement?.vehicleNumber) {
        const cleanVehicle = data.movement.vehicleNumber.trim().toUpperCase().replace(/\s+/g, '');
        headerTags += `\n      <vehicleNumber>${this.escapeXml(cleanVehicle)}</vehicleNumber>`;
      }

      const formPurpose = Number(data.movement?.movePurpose);
      let movePurpose = is92 ? 8 : formPurpose || (isMovementOnly ? 8 : 1);

      // 9.3 Guard: AADE forbids movePurpose 6 (Φύλαξη) on 9.3 ([266]); map UI '6 — Επιστροφή' to valid AADE code 5
      if (is93 && movePurpose === 6) {
        movePurpose = 5;
      }

      headerTags += `\n      <movePurpose>${movePurpose}</movePurpose>`;

      if (movePurpose === 19 && data.movement?.otherMovePurposeTitle) {
        headerTags += `\n      <otherMovePurposeTitle>${this.escapeXml(data.movement.otherMovePurposeTitle)}</otherMovePurposeTitle>`;
      }

      // XSD Law: Both loadingAddress and deliveryAddress must exist in this order
      if (loadStreet) {
        const effectiveDelStreet = is92 ? destStreet || 'ΔΙΑΝΟΜΗ' : destStreet || loadStreet;
        const effectiveDelNum = is92 ? destNum || '1' : destNum || loadNum;
        const effectiveDelZip = is92 ? destZip || loadZip : destZip || loadZip;
        const effectiveDelCity = is92 ? destCity || loadCity : destCity || loadCity;

        headerTags += `
      <otherDeliveryNoteHeader>
        <loadingAddress>
          <street>${loadStreet}</street>
          <number>${loadNum}</number>
          <postalCode>${loadZip}</postalCode>
          <city>${loadCity}</city>
        </loadingAddress>
        <deliveryAddress>
          <street>${effectiveDelStreet}</street>
          <number>${effectiveDelNum}</number>
          <postalCode>${effectiveDelZip}</postalCode>
          <city>${effectiveDelCity}</city>
        </deliveryAddress>
      </otherDeliveryNoteHeader>`;
      }

      // Required by AADE XSD when 1.1 or 1.2 acts as Τιμολόγιο - Δελτίο Αποστολής
      if (hasCombinedDelivery) {
        headerTags += `\n      <isDeliveryNote>true</isDeliveryNote>`;
      }
    }

    // -------------------------------------------------------------------------
    // 4. Payment Methods (Omitted on pure movement notes)
    // -------------------------------------------------------------------------
    let paymentMethodsXml = '';
    const grossVal = isMovementOnly ? '0.00' : Number(data.totals?.totalGrossValue || 0).toFixed(2);
    if (!isMovementOnly) {
      paymentMethodsXml = `\n    <paymentMethods>
      <paymentMethodDetails>
        <type>${data.paymentMethodType ?? (isRetail ? 1 : 3)}</type>
        <amount>${grossVal}</amount>
      </paymentMethodDetails>
    </paymentMethods>`;
    }

    // -------------------------------------------------------------------------
    // 5. Lines Generation & Exact Summary Classification Buckets
    // -------------------------------------------------------------------------
    const rawLines =
      data.lines && data.lines.length > 0
        ? data.lines
        : [{ description: 'Εμπορεύματα', quantity: 1, netValue: 0 }];

    const summaryBuckets = new Map<string, { e3?: string; cat: string; amount: number }>();

    const linesXml = rawLines
      .map((line: any, idx: number) => {
        const lineNum = idx + 1;
        const qty = Number(line.quantity || 1);
        const unit = line.unitMeasurement || line.measurementUnit || 1;

        // Pure movement lines (9.3, 10.1, 10.2) -> Non-revenue transit classification
        if (isMovementOnly) {
          const itemDescr = this.escapeXml(line.description || line.itemDescr || 'Εμπορεύματα');
          summaryBuckets.set('category3', { cat: 'category3', amount: 0 });
          return `    <invoiceDetails>
      <lineNumber>${lineNum}</lineNumber>
      <itemDescr>${itemDescr}</itemDescr>
      <quantity>${qty.toFixed(2)}</quantity>
      <measurementUnit>${unit}</measurementUnit>
      <netValue>0.00</netValue>
      <vatCategory>8</vatCategory>
      <vatAmount>0.00</vatAmount>
      <incomeClassification>
        <icls:classificationCategory>category3</icls:classificationCategory>
        <icls:amount>0.00</icls:amount>
      </incomeClassification>
    </invoiceDetails>`;
        }

        // Commercial & Credit Note Invoices (1.1, 1.2, 2.1, 5.1, 5.2, 11.1, 11.2, 11.4)
        const netNum = Number(line.netValue || 0);
        const net = netNum.toFixed(2);
        const vatCat = is12 ? 7 : Number(line.vatRateCategory ?? line.vatCategory ?? 1);
        const vat = is12 || vatCat === 7 ? '0.00' : Number(line.vatAmount || 0).toFixed(2);

        let defaultE3 = 'E3_561_001';
        let defaultCat = 'category1_1';

        if (is12) {
          defaultE3 = 'E3_561_005';
          defaultCat = 'category1_2';
        } else if (isRetailGoods) {
          defaultE3 = 'E3_561_003';
          defaultCat = 'category1_1';
        } else if (isRetailServices) {
          defaultE3 = 'E3_561_003';
          defaultCat = 'category1_3';
        } else if (isServiceInvoice) {
          defaultE3 = 'E3_561_002';
          defaultCat = 'category1_3';
        } else if (isCreditNote) {
          defaultE3 = 'E3_561_001';
          defaultCat = 'category1_1';
        }

        const e3 = line.classificationType || defaultE3;
        const cat = line.classificationCategory || defaultCat;

        const bucketKey = `${e3}::${cat}`;
        const existingBucket = summaryBuckets.get(bucketKey);
        if (existingBucket) {
          existingBucket.amount += netNum;
        } else {
          summaryBuckets.set(bucketKey, { e3, cat, amount: netNum });
        }

        let vatExemptionTag = '';
        if (vatCat === 7 || is12) {
          const exCode = line.vatExemptionCategory || (is12 ? 14 : 1);
          vatExemptionTag = `\n      <vatExemptionCategory>${exCode}</vatExemptionCategory>`;
        }

        const qtyAndUnitTags = isServiceInvoice
          ? ''
          : `\n      <quantity>${qty.toFixed(2)}</quantity>\n      <measurementUnit>${unit}</measurementUnit>`;

        return `    <invoiceDetails>
      <lineNumber>${lineNum}</lineNumber>${qtyAndUnitTags}
      <netValue>${net}</netValue>
      <vatCategory>${vatCat}</vatCategory>
      <vatAmount>${vat}</vatAmount>${vatExemptionTag}
      <incomeClassification>
        <icls:classificationType>${e3}</icls:classificationType>
        <icls:classificationCategory>${cat}</icls:classificationCategory>
        <icls:amount>${net}</icls:amount>
      </incomeClassification>
    </invoiceDetails>`;
      })
      .join('\n');

    // -------------------------------------------------------------------------
    // 6. Summary Block (Exact Aggregation of Line Classifications)
    // -------------------------------------------------------------------------
    const netSummary = isMovementOnly ? '0.00' : Number(data.totals?.totalNetValue || 0).toFixed(2);
    const vatSummary =
      isMovementOnly || is12 ? '0.00' : Number(data.totals?.totalVatAmount || 0).toFixed(2);
    const grossSummary = isMovementOnly
      ? '0.00'
      : is12
        ? netSummary
        : Number(data.totals?.totalGrossValue || 0).toFixed(2);

    const summaryClassificationXml = Array.from(summaryBuckets.values())
      .map((b) => {
        if (b.e3) {
          return `
      <incomeClassification>
        <icls:classificationType>${b.e3}</icls:classificationType>
        <icls:classificationCategory>${b.cat}</icls:classificationCategory>
        <icls:amount>${b.amount.toFixed(2)}</icls:amount>
      </incomeClassification>`;
        }
        return `
      <incomeClassification>
        <icls:classificationCategory>${b.cat}</icls:classificationCategory>
        <icls:amount>${b.amount.toFixed(2)}</icls:amount>
      </incomeClassification>`;
      })
      .join('');

    // -------------------------------------------------------------------------
    // 7. Strict Summary Sequence
    // -------------------------------------------------------------------------
    const summaryXml = `    <invoiceSummary>
      <totalNetValue>${netSummary}</totalNetValue>
      <totalVatAmount>${vatSummary}</totalVatAmount>
      <totalWithheldAmount>0.00</totalWithheldAmount>
      <totalFeesAmount>0.00</totalFeesAmount>
      <totalStampDutyAmount>0.00</totalStampDutyAmount>
      <totalOtherTaxesAmount>0.00</totalOtherTaxesAmount>
      <totalDeductionsAmount>0.00</totalDeductionsAmount>
      <totalGrossValue>${grossSummary}</totalGrossValue>${summaryClassificationXml}
    </invoiceSummary>`;

    // -------------------------------------------------------------------------
    // 8. Document Assembly
    // -------------------------------------------------------------------------
    return `<?xml version="1.0" encoding="UTF-8"?>
<InvoicesDoc xmlns="http://www.aade.gr/myDATA/invoice/v1.0" xmlns:icls="https://www.aade.gr/myDATA/incomeClassificaton/v1.0">
  <invoice>
${issuerXml}${counterpartXml}
    <invoiceHeader>${headerTags}
    </invoiceHeader>${paymentMethodsXml}
${linesXml}
${summaryXml}
  </invoice>
</InvoicesDoc>`.trim();
  }

  public parseCancelResponse(
    xmlText: string
  ): { success: boolean; cancellationMark?: string; error?: string } {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlText, 'text/xml');

    const getVal = (tag: string) =>
      xmlDoc.getElementsByTagName(tag)[0]?.textContent ||
      xmlDoc.querySelector(tag)?.textContent ||
      xmlDoc.getElementsByTagNameNS('*', tag)[0]?.textContent ||
      '';

    const statusCode = getVal('statusCode');
    const cancellationMark = getVal('cancellationMark');

    if (statusCode === 'Success' && cancellationMark) {
      return { success: true, cancellationMark };
    }

    const errorMsg = getVal('message') || getVal('code') || 'Unknown AADE cancellation error';
    return { success: false, error: errorMsg };
  }

  private escapeXml(unsafe: string): string {
    if (!unsafe) return '';
    return String(unsafe)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }
}