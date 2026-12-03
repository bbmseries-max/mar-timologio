import { Component, output, ViewChild, ElementRef, inject, input, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { InvoicePrintEngineService } from '@core/services/invoice-print-engine.service';

export interface PrintableVatBreakdown {
  vatPercentage: number;
  netValue: number;
  vatAmount: number;
}

export interface PrintableAddress {
  street?: string;
  number?: string;
  postalCode?: string;
  city?: string;
  [key: string]: any;
}

export interface PrintableInvoiceData {
  series: string;
  documentNumber: number | string;
  issueDate: string;
  invoiceType?: string;
  status?: string;
  isCancelled?: boolean;
  issuer?: {
    legalName?: string;
    tradeName?: string;
    afm?: string;
    doy?: string;
    activity?: string;
    branch?: number | string;
    address?: {
      street?: string;
      number?: string;
      postalCode?: string;
      city?: string;
      [key: string]: any;
    };
    phone?: string;
    email?: string;
    [key: string]: any;
  } | any;
  customer?: {
    id?: string;
    legalName?: string;
    tradeName?: string;
    afm?: string;
    doy?: string;
    doyDescr?: string;
    email?: string;
    phone?: string;
    address?: {
      street?: string;
      number?: string;
      postalCode?: string;
      city?: string;
      [key: string]: any;
    };
    [key: string]: any;
  } | any;
  lines: Array<{
    lineNumber?: number;
    description: string;
    quantity: number;
    unitPrice: number;
    discountPercentage?: number;
    netValue: number;
    vatPercentage?: number;
    totalValue: number;
    measurementUnit?: string | number;
    unitMeasurement?: string | number;
    [key: string]: any;
  }>;
  totals?: {
    totalNetValue: number;
    totalVatAmount: number;
    totalWithheldAmount?: number;
    totalFeesAmount?: number;
    totalStampDutyAmount?: number;
    totalOtherTaxesAmount?: number;
    totalDeductionsAmount?: number;
    totalGrossValue: number;
    vatBreakdowns?: any[];
    [key: string]: any;
  } | any;
  mark?: string;
  uid?: string;
  qrUrl?: string;
  xmlPayload?: string;
  movement?: any;
  providerSignature?: string;
  [key: string]: any;
}

@Component({
  selector: 'maranth-invoice-print',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './invoice-print.component.html',
  styleUrls: ['./invoice-print.component.css'],
})
export class InvoicePrintComponent {
  @ViewChild('printContainer') printContainerRef?: ElementRef<HTMLElement>;
  private readonly printEngine = inject(InvoicePrintEngineService);
  private readonly elRef = inject(ElementRef);

  readonly invoice = input<any>(null);
  public readonly close = output<void>();

  readonly activeMode = signal<'a4' | 'thermal80'>('a4');
  readonly copied = signal<boolean>(false);

  public async printDocument(): Promise<void> {
    const el = this.printContainerRef?.nativeElement;
    if (!el) return;
    await this.printEngine.printElement(el, this.activeMode());
  }

  public triggerBrowserPrint(event?: Event): void {
    if (event) {
      event.preventDefault();
      event.stopPropagation();
    }
    this.triggerPrint();
  }

  public triggerPrint(): void {
    const element = this.printContainerRef?.nativeElement;
    if (!element) {
      console.error('Print container element not found via ViewChild!');
      return;
    }
    this.printEngine.printElement(element, this.activeMode());
  }

  public copyXml(): void {
    const xml = this.invoice()?.xmlPayload;
    if (xml) {
      navigator.clipboard.writeText(xml);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 2000);
    }
  }

  public getDocTitle(type?: string): string {
    switch (String(type || '').trim()) {
      case '1.1':
        return this.invoice()?.movement?.isDeliveryNote
          ? 'ΤΙΜΟΛΟΓΙΟ ΠΩΛΗΣΗΣ – ΔΕΛΤΙΟ ΑΠΟΣΤΟΛΗΣ'
          : 'ΤΙΜΟΛΟΓΙΟ ΠΩΛΗΣΗΣ';
      case '1.2':
        return 'ΤΙΜΟΛΟΓΙΟ ΠΩΛΗΣΗΣ / ΕΝΔΟΚΟΙΝΟΤΙΚΕΣ';
      case '1.3':
        return 'ΤΙΜΟΛΟΓΙΟ ΠΩΛΗΣΗΣ / ΕΞΑΓΩΓΕΣ';
      case '2.1':
        return 'ΤΙΜΟΛΟΓΙΟ ΠΑΡΟΧΗΣ ΥΠΗΡΕΣΙΩΝ';
      case '5.1':
        return 'ΠΙΣΤΩΤΙΚΟ ΤΙΜΟΛΟΓΙΟ (ΣΥΣΧΕΤΙΖΟΜΕΝΟ)';
      case '5.2':
        return 'ΠΙΣΤΩΤΙΚΟ ΤΙΜΟΛΟΓΙΟ';
      case '8.1':
        return 'ΕΝΔΟΚΟΙΝΟΤΙΚΗ ΠΑΡΟΧΗ ΥΠΗΡΕΣΙΩΝ';
      case '9.1':
        return 'ΣΥΣΧΕΤΙΖΟΜΕΝΟ ΔΕΛΤΙΟ ΑΠΟΣΤΟΛΗΣ';
      case '9.2':
        return 'ΣΥΓΚΕΝΤΡΩΤΙΚΟ ΔΕΛΤΙΟ ΔΙΑΚΙΝΗΣΗΣ';
      case '9.3':
        return 'ΔΕΛΤΙΟ ΑΠΟΣΤΟΛΗΣ';
      case '10.1':
        return 'ΔΕΛΤΙΟ ΠΟΣΟΤΙΚΗΣ ΠΑΡΑΛΑΒΗΣ (ΣΥΣΧΕΤΙΖΟΜΕΝΟ)';
      case '10.2':
        return 'ΔΕΛΤΙΟ ΠΟΣΟΤΙΚΗΣ ΠΑΡΑΛΑΒΗΣ';
      case '11.1':
        return 'ΑΠΟΔΕΙΞΗ ΛΙΑΝΙΚΗΣ ΠΩΛΗΣΗΣ';
      case '11.2':
        return 'ΑΠΟΔΕΙΞΗ ΠΑΡΟΧΗΣ ΥΠΗΡΕΣΙΩΝ';
      case '11.4':
        return 'ΠΙΣΤΩΤΙΚΟ ΣΤΟΙΧΕΙΟ ΛΙΑΝΙΚΗΣ';
      default:
        return 'ΠΑΡΑΣΤΑΤΙΚΟ';
    }
  }

  public isDispatch(): boolean {
    const t = String(this.invoice()?.invoiceType || '').trim();
    return ['9.1', '9.2', '9.3', '10.1', '10.2'].includes(t);
  }

  public getPurposeLabel(purposeCode?: string | number): string {
    switch (String(purposeCode)) {
      case '1':
        return 'Πώληση';
      case '2':
        return 'Πώληση για λογαριασμό τρίτων';
      case '3':
        return 'Δειγματισμός';
      case '4':
        return 'Έκθεση';
      case '5':
        return 'Επιστροφή';
      case '6':
        return 'Φύλαξη';
      case '7':
        return 'Επεξεργασία / Συναρμολόγηση';
      case '8':
        return 'Μεταξύ εγκαταστάσεων οντότητας';
      case '19':
        return 'Λοιπές Διακινήσεις';
      default:
        return 'Διακίνηση';
    }
  }

  public isRetailDoc(type?: string): boolean {
    const t = type || this.invoice()?.invoiceType;
    return t === '11.1' || t === '11.2';
  }

  public getCustomerAddress(customer: any): string {
    if (!customer) return '';
    const addr = customer.address || customer;
    const street = addr.street || '';
    const number = addr.number || '';
    const postalCode = addr.postalCode || '';
    const city = addr.city || '';
    return [street, number, postalCode, city].filter(Boolean).join(' ').trim();
  }

  public getUnitLabel(unit: string | number | undefined, _type?: string): string {
    switch (String(unit)) {
      case '1': return 'Τεμ.';
      case '2': return 'Κιλά';
      case '3': return 'Λίτρα';
      case '4': return 'Μέτρα';
      case '5': return 'Ώρες';
      case '6': return 'Μήνες';
      default: return 'Τεμ.';
    }
  }

  public getQrImageUrl(qrUrl?: string): string {
    if (!qrUrl) return '';
    return `https://api.qrserver.com/v1/create-qr-code/?size=160x160&data=${encodeURIComponent(qrUrl)}`;
  }
}