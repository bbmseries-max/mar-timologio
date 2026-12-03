import {
  Component,
  ChangeDetectionStrategy,
  signal,
  HostListener,
  computed,
  inject,
  OnInit,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { InvoiceTotals } from '@core/models/aade.models';
import { LocalInvoiceRecord, TenantSettingsRecord } from '@core/models/database.models';
import { PrintableInvoiceData, InvoicePrintComponent } from '../invoice-print/invoice-print.component';
import { MyDataService } from '@core/services/mydata.service';
import { LocalDbService } from '../../../core/services/local-db.service';
import { TenantIntegrationService } from '@core/services/tenant-integration.service';

export type StatusFilterType = 'ALL' | 'TRANSMITTED' | 'CANCELLED' | 'DRAFT' | 'FAILED';

const DISPATCH_TYPES = ['9.1', '9.2', '9.3', '10.1', '10.2'];
const CREDIT_NOTE_TYPES = ['5.1', '5.2', '11.4'];
const RETAIL_TYPES = ['11.1', '11.2', '11.4'];

@Component({
  selector: 'app-invoice-list',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink, InvoicePrintComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './invoice-list.component.html',
})
export class InvoiceListComponent implements OnInit {
  @HostListener('document:keydown.escape')
  public onEscape(): void {
    if (this.selectedInvoiceForPrint()) {
      this.closePrintModal();
    }
  }

  private readonly myDataService = inject(MyDataService);
  private readonly db = inject(LocalDbService);
  private readonly tenantService = inject(TenantIntegrationService);

  // Raw data from Dexie
  public readonly allInvoices = signal<any[]>([]);
  public readonly isLoading = signal<boolean>(true);

  // Filter Signals
  public readonly searchQuery = signal<string>('');
  public readonly statusFilter = signal<StatusFilterType>('ALL');
  public readonly seriesFilter = signal<string>('ALL');
  public readonly dateFrom = signal<string>('');
  public readonly dateTo = signal<string>('');

  // Print modal state
  public readonly selectedInvoiceForPrint = signal<any | null>(null);
  public readonly isCancelling = signal<Record<string, boolean>>({});

  public isCancellingInvoice(id: unknown): boolean {
    if (id == null) return false;
    return Boolean(this.isCancelling()[String(id)]);
  }

  public isInvoiceCancelled(inv: LocalInvoiceRecord): boolean {
    return Boolean(inv.cancelledAt) || inv.transmissionStatus === ('CANCELLED' as any);
  }

  // Computed: Distinct available series
  public readonly availableSeries = computed(() => {
    const set = new Set<string>();
    for (const inv of this.allInvoices()) {
      if (inv.series) set.add(inv.series.toUpperCase());
    }
    return ['ALL', ...Array.from(set)];
  });

  // Computed: Filtered list matching all criteria
  public readonly filteredInvoices = computed(() => {
    const list = this.allInvoices();
    const query = this.searchQuery().trim().toLowerCase();
    const status = this.statusFilter();
    const series = this.seriesFilter();
    const from = this.dateFrom();
    const to = this.dateTo();

    return list.filter((inv) => {
      if (status === 'TRANSMITTED' && (inv.transmissionStatus !== 'TRANSMITTED' || !inv.mark)) return false;
      if (status === 'CANCELLED' && inv.transmissionStatus !== 'CANCELLED') return false;
      if (status === 'DRAFT' && (inv.transmissionStatus !== 'DRAFT' || !!inv.mark)) return false;
      if (status === 'FAILED' && inv.transmissionStatus !== 'FAILED') return false;

      if (series !== 'ALL' && (inv.series || '').toUpperCase() !== series) return false;

      if (from && inv.issueDate < from) return false;
      if (to && inv.issueDate > to) return false;

      if (query) {
        const fullDoc = `${inv.series || ''}-${inv.documentNumber || ''}`.toLowerCase();
        const name = (inv.customerName || '').toLowerCase();
        const afm = (inv.customerAfm || '').toLowerCase();
        const mark = (inv.mark || '').toLowerCase();
        const cancelMark = (inv.cancellationMark || '').toLowerCase();

        return (
          fullDoc.includes(query) ||
          name.includes(query) ||
          afm.includes(query) ||
          mark.includes(query) ||
          cancelMark.includes(query)
        );
      }

      return true;
    });
  });

  // Computed: KPI Totals (excludes cancelled & 0-value dispatch notes; subtracts credit notes)
  public readonly kpiSummary = computed(() => {
    const items = this.filteredInvoices();
    let grossTotal = 0;
    let netTotal = 0;
    let vatTotal = 0;
    let transmittedCount = 0;
    let cancelledCount = 0;
    let draftCount = 0;

    for (const inv of items) {
      if (inv.transmissionStatus === 'CANCELLED') {
        cancelledCount++;
        continue;
      }
      if (inv.transmissionStatus === 'DRAFT') {
        draftCount++;
      } else if (inv.mark) {
        transmittedCount++;
      }

      const docType = String(inv.invoiceType || '').trim();
      if (DISPATCH_TYPES.includes(docType)) {
        continue;
      }

      const sign = CREDIT_NOTE_TYPES.includes(docType) ? -1 : 1;
      grossTotal += sign * Number(inv.totalGross || 0);
      netTotal += sign * Number(inv.totalNet || 0);
      vatTotal += sign * Number(inv.totalVat || 0);
    }

    return {
      grossTotal,
      netTotal,
      vatTotal,
      transmittedCount,
      cancelledCount,
      draftCount,
      totalCount: items.length,
    };
  });

  public async ngOnInit(): Promise<void> {
    await this.loadInvoices();
  }

  public async loadInvoices(): Promise<void> {
    this.isLoading.set(true);
    try {
      const records = await this.db.invoices.toArray();
      records.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
      this.allInvoices.set(records);
    } finally {
      this.isLoading.set(false);
    }
  }

  public exportCsv(): void {
    const rows = this.filteredInvoices();
    if (!rows.length) {
      alert('Δεν υπάρχουν δεδομένα προς εξαγωγή.');
      return;
    }

    const headers = [
      'Σειρά',
      'Αριθμός',
      'Ημερομηνία',
      'Τύπος',
      'Πελάτης',
      'ΑΦΜ',
      'Καθαρή',
      'ΦΠΑ',
      'Σύνολο',
      'Κατάσταση',
      'MARK',
      'Cancel MARK',
    ];
    const csvContent = [
      headers.join(';'),
      ...rows.map((r) => {
        const isDisp = DISPATCH_TYPES.includes(String(r.invoiceType || '').trim());
        const isRet = RETAIL_TYPES.includes(String(r.invoiceType || '').trim());
        return [
          r.series,
          r.documentNumber,
          r.issueDate,
          r.invoiceType,
          `"${(isRet ? 'Πελάτης Λιανικής' : r.customerName || '').replace(/"/g, '""')}"`,
          isRet ? '' : r.customerAfm || '',
          (isDisp ? 0 : r.totalNet || 0).toFixed(2),
          (isDisp ? 0 : r.totalVat || 0).toFixed(2),
          (isDisp ? 0 : r.totalGross || 0).toFixed(2),
          r.transmissionStatus,
          r.mark || '',
          r.cancellationMark || '',
        ].join(';');
      }),
    ].join('\r\n');

    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', `Invoices_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  public async onCancelInvoice(inv: any): Promise<void> {
    if (!inv?.mark) {
      alert('Το παραστατικό δεν έχει έγκυρο MARK από την ΑΑΔΕ (είναι πρόχειρο ή δεν απεστάλη).');
      return;
    }

    const docRef = `${inv.series || 'DEV'}-${inv.documentNumber || inv.aa || 1}`;
    if (!confirm(`Είστε βέβαιοι για την ακύρωση του παραστατικού ${docRef} (MARK: ${inv.mark});`)) {
      return;
    }

    this.isCancelling.update((state) => ({ ...state, [inv.id]: true }));

    try {
      const res = await this.myDataService.cancelInvoice(inv);

      if (res.success && res.cancellationMark) {
        await (this.db as any).invoices.update(inv.id, {
          transmissionStatus: 'CANCELLED',
          status: 'CANCELLED',
          cancellationMark: res.cancellationMark,
          cancelledAt: Date.now(),
          updatedAt: Date.now(),
        });

        await this.loadInvoices();
        alert(`✅ Επιτυχής ακύρωση!\nΑριθμός Ακύρωσης (Cancellation MARK): ${res.cancellationMark}`);
      } else {
        const errMsg = res.errors?.join('\n') || 'Η ακύρωση απορρίφθηκε.';
        alert(`❌ Αποτυχία ακύρωσης:\n${errMsg}`);
      }
    } catch (err: any) {
      console.error('Cancel error:', err);
      alert(`❌ Σφάλμα συστήματος κατά την ακύρωση: ${err?.message || err}`);
    } finally {
      this.isCancelling.update((state) => ({ ...state, [inv.id]: false }));
    }
  }

  public async deleteDraft(id: string | number): Promise<void> {
    if (!confirm('Θέλετε να διαγράψετε αυτό το πρόχειρο;')) return;
    try {
      const resolvedId = typeof id === 'string' && !Number.isNaN(Number(id)) ? Number(id) : id;
      await this.db.invoices.delete(resolvedId as any);
      await this.loadInvoices();
    } catch (err) {
      console.error('Failed to delete draft:', err);
    }
  }

  public viewInvoice(inv: LocalInvoiceRecord): void {
    if (!inv) return;

    let snapshot: any = {};
    try {
      snapshot = inv.payloadJson ? JSON.parse(inv.payloadJson) : {};
    } catch (e) {
      console.error('Failed to parse invoice payloadJson', e);
    }

    const savedIssuer = snapshot.issuer || {};
    const tenantSvc = this.tenantService as any;
    const tenant: Partial<TenantSettingsRecord> =
      (typeof tenantSvc?.settings === 'function' ? tenantSvc.settings() : null) ||
      (typeof tenantSvc?.tenantRecord === 'function' ? tenantSvc.tenantRecord() : null) ||
      (typeof tenantSvc?.currentTenantData === 'function' ? tenantSvc.currentTenantData() : null) ||
      tenantSvc?.currentTenant ||
      {};

    const docType = String(inv.invoiceType || snapshot.invoiceType || '').trim();
    const isRetail = RETAIL_TYPES.includes(docType);
    const isDisp = DISPATCH_TYPES.includes(docType);

    const savedCustomer = snapshot.customer || snapshot.counterpart;
    const resolvedCustomer = isRetail
      ? {
          legalName: 'ΠΕΛΑΤΗΣ ΛΙΑΝΙΚΗΣ',
          afm: '—',
          doy: '',
          address: { street: '', number: '', postalCode: '', city: '' },
        }
      : {
          legalName: savedCustomer?.legalName || inv.customerName || '—',
          afm: savedCustomer?.afm || savedCustomer?.vatNumber || inv.customerAfm || '',
          doy: savedCustomer?.doy || '',
          address: savedCustomer?.address || {
            street: savedCustomer?.street || '',
            number: savedCustomer?.number || '',
            postalCode: savedCustomer?.postalCode || '',
            city: savedCustomer?.city || '',
          },
        };

    const totalsSource = snapshot.totals || {};
    const resolvedTotals: InvoiceTotals = isDisp
      ? {
          totalNetValue: 0,
          totalVatAmount: 0,
          totalGrossValue: 0,
          vatBreakdowns: [],
        }
      : {
          totalNetValue: Number(totalsSource.totalNetValue ?? (inv as any).totalNetValue ?? (inv as any).totalNet ?? 0),
          totalVatAmount: Number(totalsSource.totalVatAmount ?? (inv as any).totalVatAmount ?? (inv as any).totalVat ?? 0),
          totalGrossValue: Number(totalsSource.totalGrossValue ?? (inv as any).totalGrossValue ?? (inv as any).totalGross ?? 0),
          vatBreakdowns: totalsSource.vatBreakdowns || [],
        };

    const resolvedLines =
      Array.isArray(snapshot.lines) && snapshot.lines.length > 0
        ? snapshot.lines
        : Array.isArray((inv as any).lines)
          ? (inv as any).lines
          : [];

    const isCancelled =
      inv.transmissionStatus === ('CANCELLED' as any) ||
      String((inv as any).status || '').toUpperCase() === 'CANCELLED' ||
      snapshot.isCancelled === true;

    const printableData: PrintableInvoiceData = {
      series: inv.series || snapshot.series || 'Α',
      documentNumber: Number(inv.documentNumber || snapshot.documentNumber || 1),
      issueDate: inv.issueDate || snapshot.issueDate || new Date().toISOString().substring(0, 10),
      invoiceType: docType || '1.1',
      issuer: {
        legalName: savedIssuer.legalName || tenant.legalName || 'ΜΑΡΑΝΘ ΜΟΝΟΠΡΟΣΩΠΗ ΙΚΕ',
        tradeName: savedIssuer.tradeName || tenant.tradeName || '',
        afm: savedIssuer.afm || tenant.afm || '067424104',
        doy: savedIssuer.doy || tenant.doy || 'ΚΕΦΟΔΕ ΑΤΤΙΚΗΣ',
        branch: savedIssuer.branch ?? tenant.branch ?? 0,
        address: savedIssuer.address || {
          street: tenant.street || 'ΒΑΡΔΟΥΝΙΩΤΗ',
          number: tenant.number || '11',
          postalCode: tenant.postalCode || '11522',
          city: tenant.city || 'ΑΘΗΝΑ',
        },
        phone: savedIssuer.phone || tenant.phone || '',
        email: savedIssuer.email || tenant.email || '',
        activity:
          savedIssuer.activity ||
          (tenant as any).activity ||
          (tenant as any).businessActivity ||
          'Εμπορικές Δραστηριότητες',
      },
      customer: resolvedCustomer as any,
      lines: resolvedLines,
      totals: resolvedTotals,
      notes: snapshot.notes || (inv as any).notes || '',
      previousBalance: snapshot.previousBalance ?? (inv as any).previousBalance,
      movement: snapshot.movement || (inv as any).movement,
      mark: inv.mark || snapshot.mark || '—',
      uid: inv.uid || snapshot.uid || '—',
      qrUrl: inv.qrUrl || snapshot.qrUrl || '',
      providerSignature: (inv as any).providerSignature || snapshot.providerSignature,
      xmlPayload: snapshot.xmlPayload || (inv as any).xmlPayload || (inv as any).rawXml || '',
      status: isCancelled ? 'CANCELLED' : (inv as any).status || snapshot.status || 'TRANSMITTED',
      isCancelled,
    };

    this.selectedInvoiceForPrint.set(printableData);
  }

  public closePrintModal(): void {
    this.selectedInvoiceForPrint.set(null);
  }
}