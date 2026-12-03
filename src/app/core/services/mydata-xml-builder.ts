// src/app/services/mydata-xml-builder.ts

export interface InvoiceMovementData {
  isDeliveryNote?: boolean;
  vehicleNumber?: string;
  movePurpose?: number; // 1 = Πώληση, 5 = Επιστροφή, 8 = Μεταξύ εγκαταστάσεων οντότητας, κ.λπ.
  otherMovePurposeTitle?: string;
  dispatchDateTime?: string;
  correlatedMark?: string;
  addressFrom?: { street: string; number?: string; postalCode: string; city: string };
  addressTo?: { street: string; number?: string; postalCode: string; city: string };
}

export interface InvoiceLineItem {
  lineNumber?: number;
  description?: string;
  quantity?: number;
  unitMeasurement?: string | number;
  unitPrice?: number;
  netValue: number;
  vatCategory?: number;            // 1 = 24%, 2 = 13%, 3 = 6%, 7 = 0% (χωρίς ΦΠΑ), 8 = Εγγραφές χωρίς ΦΠΑ (9.3)
  vatRateCategory?: number;        // fallback compatibility
  vatExemptionCategory?: number;   // Required when vatCategory === 7 (e.g. 14 = Ενδοκοινοτικές Άρθρο 28)
  vatAmount: number;
  classificationType?: string;     // e.g. 'E3_561_001', 'E3_561_003'
  classificationCategory?: string; // e.g. 'category1_1', 'category1_3'
  incomeClassification?: {
    classificationType?: string;
    classificationCategory?: string;
    amount?: number;
  };
}

export interface InvoicePayload {
  series: string;
  aa: string | number;
  issueDate: string; // YYYY-MM-DD
  invoiceType: string; // '1.1', '1.2', '2.1', '5.1', '5.2', '9.3', '10.1', '10.2', '11.1', '11.2', '11.4'
  currency?: string;
  correlatedInvoices?: string[];
  issuerAfm: string;
  issuerName?: string;
  issuerCountry?: string;
  issuerBranch?: number;
  issuerAddress?: {
    street?: string;
    number?: string;
    postalCode?: string;
    city?: string;
  };
  counterpartAfm?: string;
  counterpartName?: string;
  counterpartCountry?: string;
  counterpartBranch?: number;
  counterpartAddress?: {
    street?: string;
    number?: string;
    postalCode?: string;
    city?: string;
  };
  movement?: InvoiceMovementData;
  lines: InvoiceLineItem[];
  totalNet: number;
  totalVat: number;
  totalGross: number;
  paymentMethodType?: number; // 1 = Μετρητά, 3 = Τραπεζικός Λογαριασμός, 5 = Επί Πιστώσει, 7 = POS
}

interface AddressShape {
  street?: string;
  number?: string;
  postalCode?: string;
  city?: string;
}

export function buildInvoicesDocXml(data: InvoicePayload): string {
  const invType = String(data.invoiceType || '1.1').trim();
  const is91 = invType === '9.1';
  const is92 = invType === '9.2';
  const is93 = invType === '9.3';
  const is101 = invType === '10.1';
  const is102 = invType === '10.2';
  const is12 = invType === '1.2';
  const isCreditNote = invType === '5.1' || invType === '5.2' || invType === '11.4';

  const isMovementOnly = is91 || is92 || is93 || is101 || is102;
  const hasCombinedDelivery =
    !isMovementOnly &&
    Boolean(
      data.movement?.isDeliveryNote ||
        data.movement?.vehicleNumber ||
        data.movement?.movePurpose ||
        data.movement?.dispatchDateTime
    );

  const hasMovementDetails = isMovementOnly || hasCombinedDelivery;
  const isRetail = invType === '11.1' || invType === '11.2' || invType === '11.4';
  const isServiceInvoice = invType === '2.1' || invType === '11.2';

  // ---------------------------------------------------------------------------
  // 1. Dynamic Issuer Loading Address (with Demo Safe Fallback)
  // ---------------------------------------------------------------------------
  const fromAddr: AddressShape =
    (data.movement?.addressFrom as AddressShape) ||
    (data.issuerAddress as AddressShape) ||
    {};

  const loadStreet = escapeXml((fromAddr.street || 'ΒΑΡΔΟΥΝΙΩΤΗ').trim());
  const rawLoadNum = fromAddr.number || '11';
  const loadNum = escapeXml(rawLoadNum && rawLoadNum !== '0' ? rawLoadNum : '11');
  const loadZip = escapeXml((fromAddr.postalCode || '11522').trim());
  const loadCity = escapeXml((fromAddr.city || 'ΑΘΗΝΑ').trim());

  let issuerExtraXml = '';
  if (hasMovementDetails) {
    issuerExtraXml = `
      <name>${escapeXml(data.issuerName || 'MARANTH MON IKE')}</name>
      <address>
        <street>${loadStreet}</street>
        <number>${loadNum}</number>
        <postalCode>${loadZip}</postalCode>
        <city>${loadCity}</city>
      </address>`;
  }

  const issuerXml = `    <issuer>
      <vatNumber>${data.issuerAfm.replace(/\D/g, '')}</vatNumber>
      <country>${(data.issuerCountry || 'GR').toUpperCase()}</country>
      <branch>${data.issuerBranch ?? 0}</branch>${issuerExtraXml}
    </issuer>`;

  // ---------------------------------------------------------------------------
  // 2. Counterpart XML (Strict AADE XSD Rules)
  // ---------------------------------------------------------------------------
  const toAddr: AddressShape =
    (data.movement?.addressTo as AddressShape) ||
    (data.counterpartAddress as AddressShape) ||
    {};

  const delStreet = escapeXml((toAddr.street || data.counterpartAddress?.street || 'ΟΚΑΑ Λ35 Λ37 Μ36').trim());
  const rawDelNum = toAddr.number || data.counterpartAddress?.number || '1';
  const delNum = escapeXml(rawDelNum && rawDelNum !== '0' ? rawDelNum : '1');
  const delZip = escapeXml((toAddr.postalCode || data.counterpartAddress?.postalCode || '18233').trim());
  const delCity = escapeXml((toAddr.city || data.counterpartAddress?.city || 'ΑΓ Ι ΡΕΝΤΗΣ').trim());

  let counterpartXml = '';
  if (!isRetail) {
    if (is92) {
      counterpartXml = `
    <counterpart>
      <vatNumber>000000000</vatNumber>
      <country>GR</country>
      <branch>0</branch>
      <name>ΣΥΓΚΕΝΤΡΩΤΙΚΗ ΔΙΑΚΙΝΗΣΗ</name>
      <address>
        <street>${delStreet}</street>
        <number>${delNum}</number>
        <postalCode>${delZip}</postalCode>
        <city>${delCity}</city>
      </address>
    </counterpart>`;
    } else if (data.counterpartAfm && data.counterpartAfm.replace(/\D/g, '').trim() !== '') {
      const cpCountry = (data.counterpartCountry || (is12 ? 'CY' : 'GR')).toUpperCase();
      const isGreek = cpCountry === 'GR';

      // AADE XSD: For GR counterparts, <name> and <address> are ONLY permitted on movement/delivery documents
      const allowNameAndAddress = !isGreek || hasMovementDetails;
      const nameTag =
        allowNameAndAddress && data.counterpartName
          ? `\n      <name>${escapeXml(data.counterpartName)}</name>`
          : '';

      let addressXml = '';
      if (allowNameAndAddress && delStreet) {
        addressXml = `
      <address>
        <street>${delStreet}</street>
        <number>${delNum}</number>
        <postalCode>${delZip}</postalCode>
        <city>${delCity}</city>
      </address>`;
      }

      counterpartXml = `
    <counterpart>
      <vatNumber>${data.counterpartAfm.replace(/\D/g, '').trim()}</vatNumber>
      <country>${cpCountry}</country>
      <branch>${data.counterpartBranch ?? 0}</branch>${nameTag}${addressXml}
    </counterpart>`;
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Invoice Header (Strict XSD Sequence)
  // ---------------------------------------------------------------------------
  let headerTags = `
      <series>${escapeXml(data.series || 'DEV')}</series>
      <aa>${data.aa}</aa>
      <issueDate>${data.issueDate}</issueDate>
      <invoiceType>${invType}</invoiceType>`;

  if (!isMovementOnly) {
    headerTags += `\n      <currency>${data.currency || 'EUR'}</currency>`;
  }

  // Correlated MARKs (Mandatory for 5.1, 11.4, 9.1, 10.1)
  const corrMarks: string[] = [
    ...(data.correlatedInvoices || []),
    ...(data.movement?.correlatedMark ? [data.movement.correlatedMark] : []),
  ]
    .map((m) => String(m).trim())
    .filter(Boolean);

  if (!is92) {
    for (const mark of corrMarks) {
      headerTags += `\n      <correlatedInvoices>${escapeXml(mark)}</correlatedInvoices>`;
    }
  }

  // Movement Header Attributes
  if (hasMovementDetails) {
    const mv = data.movement || {};
    const dt = mv.dispatchDateTime ? String(mv.dispatchDateTime).trim() : '';
    let dDate = data.issueDate;
    let dTime = '08:30:00';

    if (dt.includes('T')) {
      const parts = dt.split('T');
      dDate = parts[0];
      const rawTime = parts[1].replace('Z', '').split('.')[0];
      dTime = rawTime.length === 5 ? `${rawTime}:00` : rawTime;
    }

    headerTags += `\n      <dispatchDate>${dDate}</dispatchDate>`;
    headerTags += `\n      <dispatchTime>${dTime}</dispatchTime>`;

    if (mv.vehicleNumber) {
      headerTags += `\n      <vehicleNumber>${escapeXml(mv.vehicleNumber.trim().toUpperCase().replace(/\s+/g, ''))}</vehicleNumber>`;
    }

    let movePurpose = is92 ? 8 : Number(mv.movePurpose) || (isMovementOnly ? 8 : 1);
    if (is93 && movePurpose === 6) {
      movePurpose = 5;
    }
    headerTags += `\n      <movePurpose>${movePurpose}</movePurpose>`;

    if (movePurpose === 19 && mv.otherMovePurposeTitle) {
      headerTags += `\n      <otherMovePurposeTitle>${escapeXml(mv.otherMovePurposeTitle)}</otherMovePurposeTitle>`;
    }

    headerTags += `
      <otherDeliveryNoteHeader>
        <loadingAddress>
          <street>${loadStreet}</street>
          <number>${loadNum}</number>
          <postalCode>${loadZip}</postalCode>
          <city>${loadCity}</city>
        </loadingAddress>
        <deliveryAddress>
          <street>${delStreet}</street>
          <number>${delNum}</number>
          <postalCode>${delZip}</postalCode>
          <city>${delCity}</city>
        </deliveryAddress>
      </otherDeliveryNoteHeader>`;

    if (hasCombinedDelivery) {
      headerTags += `\n      <isDeliveryNote>true</isDeliveryNote>`;
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Payment Methods (Omitted on pure movement notes)
  // ---------------------------------------------------------------------------
  let paymentMethodsXml = '';
  if (!isMovementOnly) {
    const payType = data.paymentMethodType ?? (isRetail ? 1 : 3);
    const grossPay = is12 ? Number(data.totalNet || 0).toFixed(2) : Number(data.totalGross || 0).toFixed(2);
    paymentMethodsXml = `
    <paymentMethods>
      <paymentMethodDetails>
        <type>${payType}</type>
        <amount>${grossPay}</amount>
      </paymentMethodDetails>
    </paymentMethods>`;
  }

  // ---------------------------------------------------------------------------
  // 5. Line Items & Exact Summary Classification Aggregation
  // ---------------------------------------------------------------------------
  const summaryBuckets = new Map<string, { type?: string; category: string; amount: number }>();

  const lineItemsXml = data.lines
    .map((line, index) => {
      const lineNum = line.lineNumber ?? index + 1;
      const netNum = isMovementOnly ? 0 : Number(line.netValue || 0);
      const net = netNum.toFixed(2);
      const vatCat = isMovementOnly ? 8 : is12 ? 7 : (line.vatCategory ?? line.vatRateCategory ?? 1);
      const vatAmt = isMovementOnly || is12 || vatCat === 7 ? '0.00' : Number(line.vatAmount || 0).toFixed(2);
      const qty = Number(line.quantity || 1).toFixed(2);
      const unit = String(line.unitMeasurement || 1);

      const itemDescrTag =
        isMovementOnly || line.description
          ? `\n      <itemDescr>${escapeXml(line.description || 'Εμπόρευμα')}</itemDescr>`
          : '';

      let vatExemptionTag = '';
      if (!isMovementOnly && (vatCat === 7 || is12)) {
        const exCode = line.vatExemptionCategory || (is12 ? 14 : 1);
        vatExemptionTag = `\n      <vatExemptionCategory>${exCode}</vatExemptionCategory>`;
      }

      let classificationXml = '';
      if (isMovementOnly) {
        summaryBuckets.set('category3', { category: 'category3', amount: 0 });
        classificationXml = `
      <incomeClassification>
        <ic:classificationCategory>category3</ic:classificationCategory>
        <ic:amount>0.00</ic:amount>
      </incomeClassification>`;
      } else {
        const defaultCategory = is12
          ? 'category1_2'
          : isServiceInvoice
            ? 'category1_3'
            : 'category1_1';
        const defaultType = is12
          ? 'E3_561_005'
          : isCreditNote
            ? 'E3_561_001'
            : isRetail
              ? 'E3_561_003'
              : isServiceInvoice
                ? 'E3_561_002'
                : 'E3_561_001';

        const classCat =
          line.incomeClassification?.classificationCategory ||
          line.classificationCategory ||
          defaultCategory;
        const classType =
          line.incomeClassification?.classificationType ||
          line.classificationType ||
          defaultType;

        const bucketKey = `${classType}::${classCat}`;
        const existing = summaryBuckets.get(bucketKey);
        if (existing) {
          existing.amount += netNum;
        } else {
          summaryBuckets.set(bucketKey, { type: classType, category: classCat, amount: netNum });
        }

        classificationXml = `
      <incomeClassification>
        <ic:classificationType>${classType}</ic:classificationType>
        <ic:classificationCategory>${classCat}</ic:classificationCategory>
        <ic:amount>${net}</ic:amount>
      </incomeClassification>`;
      }

      return `
    <invoiceDetails>
      <lineNumber>${lineNum}</lineNumber>${itemDescrTag}
      <quantity>${qty}</quantity>
      <measurementUnit>${unit}</measurementUnit>
      <netValue>${net}</netValue>
      <vatCategory>${vatCat}</vatCategory>
      <vatAmount>${vatAmt}</vatAmount>${vatExemptionTag}${classificationXml}
    </invoiceDetails>`;
    })
    .join('');

  // ---------------------------------------------------------------------------
  // 6. Summary Totals & Exact Aggregated Income Classifications
  // ---------------------------------------------------------------------------
  const summaryClassificationXml = Array.from(summaryBuckets.values())
    .map((b) => {
      if (b.type) {
        return `
      <incomeClassification>
        <ic:classificationType>${b.type}</ic:classificationType>
        <ic:classificationCategory>${b.category}</ic:classificationCategory>
        <ic:amount>${b.amount.toFixed(2)}</ic:amount>
      </incomeClassification>`;
      }
      return `
      <incomeClassification>
        <ic:classificationCategory>${b.category}</ic:classificationCategory>
        <ic:amount>${b.amount.toFixed(2)}</ic:amount>
      </incomeClassification>`;
    })
    .join('');

  const netTotal = isMovementOnly ? '0.00' : Number(data.totalNet || 0).toFixed(2);
  const vatTotal = isMovementOnly || is12 ? '0.00' : Number(data.totalVat || 0).toFixed(2);
  const grossTotal = isMovementOnly
    ? '0.00'
    : is12
      ? netTotal
      : Number(data.totalGross || 0).toFixed(2);

  const invoiceSummaryXml = `
    <invoiceSummary>
      <totalNetValue>${netTotal}</totalNetValue>
      <totalVatAmount>${vatTotal}</totalVatAmount>
      <totalWithheldAmount>0.00</totalWithheldAmount>
      <totalFeesAmount>0.00</totalFeesAmount>
      <totalStampDutyAmount>0.00</totalStampDutyAmount>
      <totalOtherTaxesAmount>0.00</totalOtherTaxesAmount>
      <totalDeductionsAmount>0.00</totalDeductionsAmount>
      <totalGrossValue>${grossTotal}</totalGrossValue>${summaryClassificationXml}
    </invoiceSummary>`;

  // ---------------------------------------------------------------------------
  // 7. Full XML Envelope
  // ---------------------------------------------------------------------------
  return `<?xml version="1.0" encoding="UTF-8"?>
<InvoicesDoc xmlns="http://www.aade.gr/myDATA/invoice/v1.0"
             xmlns:ic="https://www.aade.gr/myDATA/incomeClassificaton/v1.0">
  <invoice>${issuerXml}${counterpartXml}
    <invoiceHeader>${headerTags}
    </invoiceHeader>${paymentMethodsXml}${lineItemsXml}${invoiceSummaryXml}
  </invoice>
</InvoicesDoc>`.trim();
}

function escapeXml(unsafe: string | number): string {
  if (unsafe === null || unsafe === undefined) return '';
  return String(unsafe)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}