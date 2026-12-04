import {
  Component,
  ChangeDetectionStrategy,
  signal,
  untracked,
  ViewChild,
  ChangeDetectorRef,
  computed,
  inject,
  effect,
  OnInit,
  OnDestroy,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { INVOICE_TYPE_GUIDES, InvoiceTypeGuide } from '@core/constants/invoice-type-info.constants';
import { FiscalDispatcherService } from '@core/services/fiscal-dispatcher.service';
import { EnvironmentBannerComponent } from './environment-banner.component';
import { Subject } from 'rxjs';
import { GsisLookupService, GsisCompanyRecord } from '@core/services/gsis-lookup.service';
import { takeUntil, debounceTime } from 'rxjs/operators';
import { MyDataService } from '@core/services/mydata.service';
import { ActivatedRoute, Router } from '@angular/router';
import { CommonModule } from '@angular/common';
import {
  FormArray,
  FormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';

import { greekAfmValidator, isValidGreekAfm } from '@core/validators/afm.validator';
import { LocalCustomerRecord, LocalDbService } from '@core/services/local-db.service';
import { CartBridgeService } from '@core/services/cart-bridge.service';
import { ProductImportModalComponent } from '../../catalog/product-import-modal.component';
import { AuthTenantService } from '@core/services/auth-tenant.service';
import { TenantIntegrationService } from '@core/services/tenant-integration.service';
import {
  VatRateCategory,
  InvoiceLineItem,
} from '@core/models/aade.models';
import {
  EU_COUNTRIES,
  NON_EU_COUNTRIES,
} from '../../../core/models/country.model';
import { Product, LocalInvoiceRecord } from '@core/models/database.models';
import { ContractAgreementComponent, ContractCustomerData } from '../../contracts/contract-agreement.component';
import { InvoicePrintComponent, PrintableInvoiceData } from '../invoice-print/invoice-print.component';
import { ExternalDocumentHandover } from '@core/models/handover.model';

const PURE_DISPATCH_TYPES = ['9.1', '9.2', '9.3', '10.1', '10.2'];
const RETAIL_TYPES = ['11.1', '11.2', '11.4'];

@Component({
  selector: 'maranth-invoice-builder',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    InvoicePrintComponent,
    ProductImportModalComponent,
    ContractAgreementComponent,
    EnvironmentBannerComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: `./invoice-builder.component.html`,
})
export class InvoiceBuilderComponent implements OnInit, OnDestroy {
  @ViewChild(InvoicePrintComponent) printComponent?: InvoicePrintComponent;
  private readonly fb = inject(FormBuilder);
  private readonly myData = inject(MyDataService);
  private readonly fiscalDispatcher = inject(FiscalDispatcherService);
  private readonly db = inject(LocalDbService);
  public readonly auth = inject(AuthTenantService);
  private readonly cartBridge = inject(CartBridgeService);
  private readonly gsisService = inject(GsisLookupService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly tenantIntegration = inject(TenantIntegrationService);
  private readonly destroy$ = new Subject<void>();

  public readonly isSubmitting = signal<boolean>(false);
  public readonly gsisLoading = signal<boolean>(false);
  public readonly gsisError = signal<string | null>(null);

  public readonly euCountries = EU_COUNTRIES;
  public readonly nonEuCountries = NON_EU_COUNTRIES;
  public customCountryMode = signal<boolean>(false);

  public readonly currentDraftId = signal<string | null>(crypto.randomUUID());
  public readonly autoSaveStatus = signal<string>('Έτοιμο');
  public readonly showImportModal = signal<boolean>(false);

  public readonly lineItemsSignal = signal<InvoiceLineItem[]>([]);
  public readonly searchQuery = signal<string>('');
  public readonly searchResults = signal<Product[]>([]);
  public readonly isSearching = signal<boolean>(false);
  private lastConsumedHandoverKey: string | null = null;
  public showTypeInfo = signal<boolean>(false);

  private handoverConsumed = false;
  public handoverReceived = false;
  readonly currentEnvironment = this.myData.currentEnvironment;
  private readonly cdr = inject(ChangeDetectorRef);

  public get isMovementDocument(): boolean {
    const type = this.currentDocType;
    const isCombinedDelivery = Boolean(this.invoiceForm?.get('movement.isDeliveryNote')?.value);
    return PURE_DISPATCH_TYPES.includes(type) || type === '1.2' || isCombinedDelivery;
  }

  public get isPureDispatch(): boolean {
    return PURE_DISPATCH_TYPES.includes(this.currentDocType);
  }

  public readonly computedTotals = computed(() => {
    if (this.isPureDispatch) {
      return {
        totalNetValue: 0,
        totalVatAmount: 0,
        totalGrossValue: 0,
      };
    }

    const lines = this.lineItemsSignal();
    let netSum = 0;
    let vatSum = 0;

    for (const line of lines) {
      const qty = Number(line.quantity) || 0;
      const price = Number(line.unitPrice) || 0;
      const discount = Number(line.discountPercentage) || 0;

      const baseAmount = qty * price;
      const net = baseAmount - baseAmount * (discount / 100);

      const vatCat = Number(line.vatRateCategory) || 1;
      let vatPct = 24;
      if (vatCat === 2) vatPct = 13;
      else if (vatCat === 3) vatPct = 6;
      else if (vatCat === 4) vatPct = 17;
      else if (vatCat === 5) vatPct = 9;
      else if (vatCat === 6) vatPct = 4;
      else if (vatCat === 7 || vatCat === 8) vatPct = 0;

      const vat = (net * vatPct) / 100;

      netSum += net;
      vatSum += vat;
    }

    const totalNet = Math.round(netSum * 100) / 100;
    const totalVat = Math.round(vatSum * 100) / 100;
    const totalGross = Math.round((totalNet + totalVat) * 100) / 100;

    return {
      totalNetValue: totalNet,
      totalVatAmount: totalVat,
      totalGrossValue: totalGross,
    };
  });

  public totalNet(): number {
    return this.computedTotals().totalNetValue;
  }

  public totalVat(): number {
    return this.computedTotals().totalVatAmount;
  }

  public totalGross(): number {
    return this.computedTotals().totalGrossValue;
  }

  public readonly selectedCustomerForContract = signal<ContractCustomerData | null>(null);
  public readonly showPrintModal = signal<boolean>(false);
  public readonly printableData = signal<PrintableInvoiceData | null>(null);

  public readonly customerSearchQuery = signal<string>('');
  public readonly customerResults = signal<LocalCustomerRecord[]>([]);

  public readonly invoiceForm = this.fb.group({
    series: ['A', Validators.required],
    correlatedMark: [''],
    documentNumber: [1, [Validators.required, Validators.min(1)]],
    issueDate: [new Date().toISOString().substring(0, 10), Validators.required],
    invoiceType: ['1.1', Validators.required],
    notes: [''],
    previousBalance: [null as number | null],
    customer: this.fb.group({
      afm: ['', [Validators.required, greekAfmValidator()]],
      legalName: ['', Validators.required],
      doy: [''],
      email: [''],
      country: ['GR'],
      street: [''],
      number: [''],
      postalCode: [''],
      city: [''],
    }),
    movement: this.fb.group({
      isDeliveryNote: [false],
      vehicleNumber: [''],
      movePurpose: [1, Validators.required],
      correlatedMark: [''],
      dispatchDateTime: [new Date().toISOString().substring(0, 16), Validators.required],
      addressFrom: this.fb.group({
        street: [''],
        number: [''],
        postalCode: [''],
        city: [''],
      }),
      addressTo: this.fb.group({
        street: [''],
        number: [''],
        postalCode: [''],
        city: [''],
      }),
    }),
    lines: this.fb.array([]),
    totals: this.fb.group({
      totalNetValue: [0],
      totalVatAmount: [0],
      totalGrossValue: [0],
    }),
  });

  public get currentDocType(): string {
    return String(this.invoiceForm?.get('invoiceType')?.value ?? '').trim();
  }

  public grandTotal(): number {
    return this.computedTotals().totalGrossValue;
  }

  get customerAfmValue(): string {
    return this.invoiceForm.get('customer.afm')?.value || '';
  }

  public get linesArray(): FormArray {
    return this.invoiceForm.get('lines') as FormArray;
  }

  get afmControl() {
    return this.invoiceForm.get('customer.afm');
  }

  get isAfmValid(): boolean {
    const ctrl = this.afmControl;
    return Boolean(ctrl && ctrl.valid && ctrl.value);
  }

  get isAfmInvalid(): boolean {
    const ctrl = this.afmControl;
    if (!ctrl) return false;
    const len = String(ctrl.value || '').trim().length;
    return ctrl.invalid && (ctrl.touched || len >= 9);
  }

  constructor() {}

  public openContractModal(): void {
    const cust = this.invoiceForm.get('customer')?.value;
    if (!cust?.afm) return;

    this.selectedCustomerForContract.set({
      legalName: cust.legalName || '',
      afm: cust.afm,
      doy: cust.doy || '',
      address: cust.street ? `${cust.street} ${cust.postalCode || ''}`.trim() : '',
      city: cust.city || '',
      postalCode: cust.postalCode || '',
      activity: 'Εμπορική Επιχείρηση',
      representativeName: cust.legalName || '',
    });
  }

  public onProductsImported(count: number): void {
    this.showImportModal.set(false);
    this.autoSaveStatus.set(`Εισήχθησαν ${count} προϊόντα με επιτυχία!`);
    const query = this.searchQuery().trim();
    if (query.length >= 2) {
      this.onSearchChange(query);
    }
  }

  public checkFormValidity(): void {
    const getInvalidControls = (formGroup: any, parentKey = ''): void => {
      Object.keys(formGroup.controls).forEach((key) => {
        const control = formGroup.get(key);
        const fullPath = parentKey ? `${parentKey}.${key}` : key;
        if (control?.invalid) {
          console.warn(`❌ INVALID FIELD: [${fullPath}]`, control.errors, 'Current value:', control.value);
        }
        if (control?.controls) {
          getInvalidControls(control, fullPath);
        }
      });
    };

    console.group('🔍 Form Validity Audit');
    console.log('Form Status:', this.invoiceForm.status);
    console.log('Form Valid?', this.invoiceForm.valid);
    getInvalidControls(this.invoiceForm);
    console.groupEnd();
  }

  async ngOnInit(): Promise<void> {
    const currentAfm = this.auth.currentTenantAfm();
    if (!currentAfm) {
      alert('Παρακαλώ καταχωρήστε πρώτα τα φορολογικά στοιχεία της επιχείρησής σας (Α.Φ.Μ., Διεύθυνση, myDATA) στις Ρυθμίσεις.');
      this.router.navigate(['/settings']);
      return;
    }

    // 1. Parse URL ?handover= into CartBridgeService / TenantIntegrationService
    this.cartBridge.checkUrlPayload();

    // 2. Subscribe to linesArray changes BEFORE applying any handover or draft
    this.linesArray.valueChanges.pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.syncLines();
    });

    // 3. Load tenant default series & notes
    const currentTenantId = this.auth.currentTenantId();
    let tenantDefaultSeries = 'Α';

    if (currentTenantId) {
      const myBusiness: any = await this.db.getSettings(currentTenantId);
      if (myBusiness) {
        tenantDefaultSeries = myBusiness.defaultSeries || 'Α';
        if (myBusiness.defaultNotes && !this.invoiceForm.get('notes')?.value) {
          this.invoiceForm.patchValue({ notes: myBusiness.defaultNotes }, { emitEvent: false });
        }
      }
    }

    const targetDraftId =
      this.route.snapshot.paramMap.get('id') ||
      this.route.snapshot.queryParamMap.get('draftId') ||
      this.route.snapshot.queryParamMap.get('id');

    const queryDocType = this.route.snapshot.queryParamMap.get('type');
    let isRestoredDraft = false;

    // 4. Single unified initialization branch (Handover -> Draft -> Query DocType -> Default Seed)
    const pendingHandover = this.tenantIntegration.pendingHandover();

    if (pendingHandover && !this.handoverConsumed) {
      this.handoverConsumed = true;
      const key = String(
        (pendingHandover as any).messageId ||
          (pendingHandover as any).correlationId ||
          JSON.stringify((pendingHandover as any).items || (pendingHandover as any).lines || '')
      );
      this.lastConsumedHandoverKey = key;

      this.invoiceForm.patchValue({ series: tenantDefaultSeries }, { emitEvent: false });
      this.applyIncomingHandover(pendingHandover);

      const docType = this.invoiceForm.get('invoiceType')?.value ?? '';
      if (docType === '9.3' || docType === '10.1') {
        await this.handleInvoiceTypeDefaults(docType);
      }

      if ((pendingHandover as any).movePurpose) {
        this.invoiceForm.get('movement.movePurpose')?.setValue(
          Number((pendingHandover as any).movePurpose),
          { emitEvent: false }
        );
      }

      this.tenantIntegration.clearPending();
      this.cartBridge.clear();
    } else if (targetDraftId) {
      let draft = await this.db.getInvoiceById(targetDraftId);
      if (!draft && !isNaN(Number(targetDraftId))) {
        draft = await this.db.getInvoiceById(Number(targetDraftId) as any);
      }

      if (draft) {
        isRestoredDraft = true;
        this.currentDraftId.set(String(draft.id));
        this.restoreDraft(draft);
      } else {
        console.warn('[InvoiceBuilder] Draft not found for id:', targetDraftId);
        this.applyDefaultSeriesAndSeed(tenantDefaultSeries);
      }
    } else if (queryDocType) {
      this.invoiceForm.patchValue({ series: tenantDefaultSeries, invoiceType: queryDocType }, { emitEvent: false });
      await this.handleInvoiceTypeDefaults(queryDocType);
    } else {
      this.applyDefaultSeriesAndSeed(tenantDefaultSeries);
    }

    // 5. Listen for live BroadcastChannel / postMessage handovers arriving AFTER initial load
    this.cartBridge.cart$.pipe(takeUntil(this.destroy$)).subscribe(async (handover) => {
      if (!handover) return;
      const key = String(
        (handover as any).messageId ||
          (handover as any).correlationId ||
          JSON.stringify((handover as any).items || (handover as any).lines || '')
      );
      if (this.lastConsumedHandoverKey === key) return;
      this.lastConsumedHandoverKey = key;
      this.handoverConsumed = true;

      this.applyIncomingHandover(handover);
      const docType = this.invoiceForm.get('invoiceType')?.value ?? '';
      await this.handleInvoiceTypeDefaults(docType);

      if ((handover as any).movePurpose) {
        this.invoiceForm.get('movement.movePurpose')?.setValue(
          Number((handover as any).movePurpose),
          { emitEvent: false }
        );
      }

      this.updateMovementDocState(docType);
      this.updateCustomerValidation(docType);
      if (this.isMovementDocument) {
        await this.populateIssuerLoadingAddress();
      }
      await this.updateNextDocumentNumber();

      this.cartBridge.clear();
      if (typeof (this.tenantIntegration as any).clearPending === 'function') {
        (this.tenantIntegration as any).clearPending();
      }
    });

    // 6. Sync movement/customer validation & document numbering for initial state
    const activeType: string = this.invoiceForm.get('invoiceType')?.value ?? '';
    this.updateMovementDocState(activeType);
    this.updateCustomerValidation(activeType);

    if (!isRestoredDraft) {
      if (this.isMovementDocument) {
        await this.populateIssuerLoadingAddress();
      }
      await this.updateNextDocumentNumber();
    }

    // 7. Reactive form listeners
    this.invoiceForm
      .get('series')
      ?.valueChanges.pipe(takeUntil(this.destroy$))
      .subscribe(async (newSeries) => {
        if (newSeries) {
          await this.updateNextDocumentNumber();
        }
      });

    this.invoiceForm
      .get('movement.isDeliveryNote')
      ?.valueChanges.pipe(takeUntil(this.destroy$))
      .subscribe(async (checked) => {
        const docType = this.currentDocType;
        this.updateMovementDocState(docType);
        if (checked) {
          await this.populateIssuerLoadingAddress();
        }
      });

    this.invoiceForm
      .get('invoiceType')
      ?.valueChanges.pipe(takeUntil(this.destroy$))
      .subscribe(async (type) => {
        const docType: string = type ?? '';

        if (docType !== '1.1' && docType !== '1.2') {
          this.invoiceForm.get('movement.isDeliveryNote')?.setValue(false, { emitEvent: false });
        }

        await this.handleInvoiceTypeDefaults(docType);
        this.updateMovementDocState(docType);
        this.updateCustomerValidation(docType);

        if (this.isMovementDocument) {
          await this.populateIssuerLoadingAddress();
        }
        await this.updateNextDocumentNumber();
      });

    this.invoiceForm.valueChanges
      .pipe(takeUntil(this.destroy$), debounceTime(400))
      .subscribe(() => {
        if (this.completedInvoice() || this.autoSaveStatus() === 'Διαβίβαση σε εξέλιξη...') {
          return;
        }
        this.autoSaveStatus.set('Αποθήκευση...');
        this.debouncedSave();
      });
  }

  public async populateIssuerLoadingAddress(): Promise<void> {
    const currentTenantId = this.auth.currentTenantId();
    const currentAfm = this.auth.currentTenantAfm();

    let s: any = null;
    try {
      if (currentTenantId && typeof (this.db as any).getSettingsForTenant === 'function') {
        s = await (this.db as any).getSettingsForTenant(currentTenantId);
      }
      if (!s && currentTenantId) {
        s = await this.db.getSettings(currentTenantId);
      }
      if (!s?.street) {
        const all = await this.db.settings.toArray();
        s =
          all.find((rec: any) => currentAfm && rec.afm === currentAfm) ||
          all.find((rec: any) => Boolean(rec.street)) ||
          all[0] ||
          null;
      }
    } catch (e) {
      console.warn('[populateIssuerLoadingAddress] Dexie read error:', e);
    }

    const activeTenant = (this.auth as any).activeTenant?.() || (this.auth as any).currentTenant?.();
    const tenantFiscal = activeTenant?.fiscalIdentity || activeTenant?.settings || {};

    const street = (s?.street || s?.address?.street || tenantFiscal?.street || '').trim();
    const number = String(s?.number || s?.address?.number || tenantFiscal?.number || '').trim();
    const postalCode = (s?.postalCode || s?.address?.postalCode || tenantFiscal?.postalCode || '').trim();
    const city = (s?.city || s?.address?.city || tenantFiscal?.city || '').trim();

    const movementGroup = this.invoiceForm.get('movement');
    if (movementGroup?.disabled) {
      movementGroup.enable({ emitEvent: false });
    }

    const addressFromGroup = this.invoiceForm.get('movement.addressFrom');
    if (addressFromGroup) {
      addressFromGroup.patchValue(
        { street, number, postalCode, city },
        { emitEvent: false }
      );
      addressFromGroup.markAsDirty();
      addressFromGroup.updateValueAndValidity({ emitEvent: false });
    }
  }

  public async onSaveDraftManually(): Promise<void> {
    if (this.completedInvoice()) return;

    try {
      const tenantId = this.auth?.currentTenantId?.() || 'tenant_minimarket';
      const formVal: any = this.invoiceForm.getRawValue();
      const series = (formVal.series || 'DEV').trim().toUpperCase();
      const mergedCorrelatedMark = String(
        formVal.correlatedMark || formVal.movement?.correlatedMark || ''
      ).trim();

      const existingDraft = await (this.db as any).invoices
        .where('tenantId')
        .equals(tenantId)
        .filter(
          (inv: any) =>
            (inv.series || '').trim().toUpperCase() === series &&
            !inv.mark &&
            inv.transmissionStatus === 'DRAFT'
        )
        .first();

      const draftId = existingDraft?.id || this.currentDraftId() || crypto.randomUUID();
      const nextDocNum = existingDraft?.documentNumber || (await (this.db as any).getNextDocumentNumber(tenantId, series));

      const draftRecord: any = {
        ...formVal,
        id: draftId,
        tenantId,
        series,
        documentNumber: nextDocNum,
        customerAfm: RETAIL_TYPES.includes(formVal.invoiceType) ? '' : formVal.customer?.afm || '',
        customerName: RETAIL_TYPES.includes(formVal.invoiceType)
          ? 'Πελάτης Λιανικής'
          : formVal.customer?.legalName || '',
        totalNet: this.computedTotals().totalNetValue,
        totalVat: this.computedTotals().totalVatAmount,
        totalGross: this.computedTotals().totalGrossValue,
        transmissionStatus: 'DRAFT',
        payloadJson: JSON.stringify({
          ...formVal,
          correlatedMark: mergedCorrelatedMark || undefined,
          lines: this.lineItemsSignal(),
        }),
        updatedAt: Date.now(),
        createdAt: existingDraft?.createdAt || Date.now(),
      };

      await (this.db as any).invoices.put(draftRecord);
      this.currentDraftId.set(draftId);
      this.autoSaveStatus.set('Αποθηκεύτηκε ως πρόχειρο!');
    } catch (err: any) {
      console.error('Error saving manual draft:', err);
    }
  }

  public async onOpenPreview(): Promise<void> {
    if (this.invoiceForm.invalid) {
      this.invoiceForm.markAllAsTouched();
      this.checkFormValidity();
      return;
    }

    const tenantId = this.auth?.currentTenantId?.() || 'tenant_minimarket';
    let settings: any =
      typeof (this.db as any).getSettingsForTenant === 'function'
        ? await (this.db as any).getSettingsForTenant(tenantId)
        : await (this.db as any).getSettings?.(tenantId);

    if (!settings?.afm) {
      const all = await (this.db as any).settings?.toArray?.();
      if (all && all.length > 0) settings = all[0];
    }

    const formVal: any = this.invoiceForm.getRawValue();
    const totals = this.computedTotals();
    const custRaw: any = formVal.customer || {};
    const isRetail = RETAIL_TYPES.includes(formVal.invoiceType || '');

    const printablePayload: any = {
      series: formVal.series || 'DEV',
      documentNumber: Number(formVal.documentNumber) || 1,
      issueDate: formVal.issueDate || new Date().toISOString().split('T')[0],
      invoiceType: formVal.invoiceType || '1.1',
      issuer: {
        legalName: settings?.legalName || 'MARANTH MON IKE',
        tradeName: settings?.companyName || settings?.legalName || 'MARANTH MON IKE',
        afm: settings?.afm || '067424104',
        doy: settings?.doy || 'ΚΕΦΟΔΕ ΑΤΤΙΚΗΣ',
        activity: settings?.activity || '',
        branch: Number(settings?.branch ?? 0),
        address: {
          street: settings?.street || 'ΒΑΡΔΟΥΝΙΩΤΗ',
          number: settings?.number || '11',
          postalCode: settings?.postalCode || '11522',
          city: settings?.city || 'ΑΘΗΝΑ',
        },
        phone: settings?.phone || '',
        email: settings?.email || '',
        website: settings?.website || '',
        logoUrl: settings?.logoUrl || '',
        bankAccounts: settings?.bankAccounts || [],
      },
      customer: isRetail
        ? {
            id: 'retail',
            legalName: 'Πελάτης Λιανικής',
            afm: '—',
            doy: '—',
            email: '',
            address: { street: '', number: '', postalCode: '', city: '' },
          }
        : {
            id: custRaw?.id || 'cust-1',
            legalName: custRaw.legalName || '—',
            afm: custRaw.afm || '—',
            doy: custRaw.doy || '—',
            email: custRaw.email || '',
            address: {
              street: custRaw.street || '',
              number: custRaw.number || '',
              postalCode: custRaw.postalCode || '',
              city: custRaw.city || '',
            },
          },
      notes: (formVal.notes || settings?.defaultNotes || '').trim(),
      previousBalance:
        formVal.previousBalance !== null && formVal.previousBalance !== ''
          ? Number(formVal.previousBalance)
          : undefined,
      lines: this.lineItemsSignal(),
      totals: {
        totalNetValue: Number(totals.totalNetValue || 0),
        totalVatAmount: Number(totals.totalVatAmount || 0),
        totalWithheldAmount: 0,
        totalFeesAmount: 0,
        totalStampDutyAmount: 0,
        totalOtherTaxesAmount: 0,
        totalDeductionsAmount: 0,
        totalGrossValue: Number(totals.totalGrossValue || 0),
      },
      mark: formVal.mark || 'ΠΡΟΕΠΙΣΚΟΠΗΣΗ',
      uid: formVal.uid || 'PREVIEW-MODE-ONLY',
      qrUrl: formVal.qrUrl || 'https://mydata.aade.gr/preview',
      xmlPayload: '',
      movement: this.isMovementDocument ? formVal.movement : undefined,
    };

    this.printableData.set(printablePayload);
    this.showPrintModal.set(true);
  }

  private applyDefaultSeriesAndSeed(defaultSeries: string): void {
    const currentSeries = this.invoiceForm.get('series')?.value;
    if (!currentSeries) {
      this.invoiceForm.get('series')?.setValue(defaultSeries, { emitEvent: false });
    }
    if (this.linesArray.length === 0) {
      this.seedInitialLine();
    }
  }

  ngOnDestroy(): void {
    clearTimeout(this.saveTimeout);
    this.destroy$.next();
    this.destroy$.complete();
  }

  private restoreDraft(draft: LocalInvoiceRecord): void {
    try {
      const payload = JSON.parse(draft.payloadJson);
      this.currentDraftId.set(draft.id == null ? null : String(draft.id));

      this.invoiceForm.enable({ emitEvent: false });
      this.invoiceForm.patchValue(
        {
          ...payload,
          correlatedMark:
            payload.correlatedMark ||
            (draft as any).correlatedMark ||
            payload.movement?.correlatedMark ||
            '',
        },
        { emitEvent: false }
      );

      this.linesArray.clear();
      if (Array.isArray(payload.lines) && payload.lines.length > 0) {
        const currentType = String(payload.invoiceType ?? payload.documentType ?? '').trim();
        const isDeltio = PURE_DISPATCH_TYPES.includes(currentType);

        for (const l of payload.lines) {
          this.linesArray.push(
            this.fb.group({
              description: [l.description || '', Validators.required],
              quantity: [l.quantity ?? 1, [Validators.required, Validators.min(0.01)]],
              unitPrice: [isDeltio ? 0 : l.unitPrice ?? 0, [Validators.required, Validators.min(0)]],
              measurementUnit: [l.measurementUnit ?? 1, Validators.required],
              discountPercentage: [l.discountPercentage || 0],
              netValue: [{ value: isDeltio ? 0 : l.netValue ?? 0, disabled: true }],
              vatRateCategory: [isDeltio ? 8 : l.vatRateCategory || 1],
              vatAmount: [{ value: isDeltio ? 0 : l.vatAmount ?? 0, disabled: true }],
              totalValue: [{ value: isDeltio ? 0 : l.totalValue ?? 0, disabled: true }],
            })
          );
        }
      } else {
        this.seedInitialLine();
      }

      this.syncLines();
      this.autoSaveStatus.set(`Επεξεργασία πρόχειρου: ${draft.series || ''} ${draft.documentNumber || ''}`);
    } catch (err) {
      console.error('[Draft Restore Error]', err);
      this.seedInitialLine();
    }
  }

  public loadLinesFromHandover(items: any[]): void {
    if (!items || !items.length) return;

    const isDeltio = this.isPureDispatch;
    this.linesArray.clear();

    for (const item of items) {
      const qty = Number(item.quantity ?? 1) || 1;
      const vatRate = isDeltio ? 0 : Number(item.vatRate ?? item.vatPercentage ?? 24);

      let unitPrice = 0;
      if (!isDeltio) {
        if (item.netUnitPrice !== undefined && Number(item.netUnitPrice) > 0) {
          unitPrice = Number(item.netUnitPrice);
        } else if (item.unitPrice !== undefined && !item.priceIncludesVat && Number(item.unitPrice) > 0) {
          unitPrice = Number(item.unitPrice);
        } else {
          const gross = Number(item.grossUnitPrice ?? item.price ?? item.unitPrice ?? 0);
          unitPrice = Number((gross / (1 + vatRate / 100)).toFixed(2));
        }
      }

      const discount = isDeltio ? 0 : Number(item.discountPercentage ?? item.discount ?? 0);
      const netValue = isDeltio ? 0 : +(qty * unitPrice * (1 - discount / 100)).toFixed(2);
      const vatAmount = isDeltio ? 0 : +(netValue * (vatRate / 100)).toFixed(2);
      const totalValue = isDeltio ? 0 : +(netValue + vatAmount).toFixed(2);

      let vatCat = 1;
      if (isDeltio) vatCat = 8;
      else if (vatRate === 13) vatCat = 2;
      else if (vatRate === 6) vatCat = 3;
      else if (vatRate === 0) vatCat = 7;

      const lineGroup = this.fb.group({
        description: [item.description || item.name || 'Εμπόρευμα', Validators.required],
        quantity: [qty, [Validators.required, Validators.min(0.01)]],
        measurementUnit: [Number(item.measurementUnit || 1), Validators.required],
        unitPrice: [unitPrice, [Validators.required, Validators.min(0)]],
        discountPercentage: [discount],
        netValue: [{ value: netValue, disabled: true }],
        vatRateCategory: [String(vatCat) as any],
        vatAmount: [{ value: vatAmount, disabled: true }],
        totalValue: [{ value: totalValue, disabled: true }],
      });

      this.linesArray.push(lineGroup);
    }

    this.syncLines();
    this.cdr.markForCheck();
  }

  private applyIncomingHandover(data: any): void {
    if (!data || !data.items || data.items.length === 0) return;
    this.handoverConsumed = true;

    const docType = String(data.invoiceType || (data.supplier ? '9.3' : '1.1'));
    const isMovementOnly = docType === '9.3' || docType === '10.1';
    const movePurpose = Number(data.movePurpose ?? (data.supplier ? 5 : 1));

    // 1. Update invoiceType FIRST so isPureDispatch / currentDocType reflects '1.1' vs '9.3'/'10.1'
    if (docType === '9.3' && movePurpose === 5) {
      this.setSupplierReturnPreset();
    } else {
      this.invoiceForm.get('invoiceType')?.setValue(docType, { emitEvent: true });
      if (isMovementOnly) {
        this.invoiceForm.get('movement.movePurpose')?.setValue(movePurpose, { emitEvent: false });
      }
    }

    // 2. Patch Counterparty (supports both POS `data.customer` and legacy `data.supplier`)
    const party = data.customer || data.supplier;
    const t = data.transport;
    const street = party?.street || party?.address?.street || '';
    const streetNum = party?.number || party?.address?.number || '';
    const postalCode = party?.postalCode || party?.address?.postalCode || '';
    const city = party?.city || party?.address?.city || '';

    this.invoiceForm.patchValue(
      {
        customer: {
          afm: party?.afm || '',
          legalName: party?.legalName || party?.name || '',
          doy: party?.doy || '',
          country: party?.country || 'GR',
          email: party?.email || '',
          street,
          number: streetNum,
          postalCode,
          city,
        },
        movement: {
          vehicleNumber: t?.vehiclePlate || t?.vehicleNumber || '',
          addressTo: {
            street,
            number: streetNum,
            postalCode,
            city,
          },
        },
      },
      { emitEvent: false }
    );

    // 3. Clear & Populate Lines cleanly
    while (this.linesArray.length > 0) {
      this.linesArray.removeAt(0, { emitEvent: false });
    }

    data.items.forEach((item: any) => {
      const qty = Number(item.quantity ?? 1) || 1;
      const vatRate = isMovementOnly
        ? 0
        : Number(item.vatRate ?? item.vatPercentage ?? 24);

      let netUnit = 0;
      if (!isMovementOnly) {
        if (item.netUnitPrice !== undefined && Number(item.netUnitPrice) > 0) {
          netUnit = Number(item.netUnitPrice);
        } else if (item.unitPrice !== undefined && !item.priceIncludesVat && Number(item.unitPrice) > 0) {
          netUnit = Number(item.unitPrice);
        } else {
          const gross = Number(item.grossUnitPrice ?? item.price ?? item.unitPrice ?? 0);
          netUnit = Number((gross / (1 + vatRate / 100)).toFixed(2));
        }
      }

      const discount = isMovementOnly
        ? 0
        : Number(item.discountPercentage ?? item.discount ?? 0);

      const vatCat = this.mapVatRateToCategory(vatRate, isMovementOnly);
      const netValue = isMovementOnly
        ? 0
        : +(qty * netUnit * (1 - discount / 100)).toFixed(2);
      const vatAmount = isMovementOnly
        ? 0
        : +(netValue * (vatRate / 100)).toFixed(2);
      const totalValue = isMovementOnly
        ? 0
        : +(netValue + vatAmount).toFixed(2);

      const row = this.fb.group({
        description: [item.description || item.name || 'Εμπόρευμα', Validators.required],
        quantity: [qty, [Validators.required, Validators.min(0.01)]],
        unitPrice: [netUnit, [Validators.required, Validators.min(0)]],
        measurementUnit: [Number(item.measurementUnit || 1), Validators.required],
        discountPercentage: [discount],
        netValue: [{ value: netValue, disabled: true }],
        vatRateCategory: [Number(vatCat)], // <-- Number (1, 2, 3, 7) to match [ngValue]="1"
        vatAmount: [{ value: vatAmount, disabled: true }],
        totalValue: [{ value: totalValue, disabled: true }],
      });

      this.linesArray.push(row, { emitEvent: false });
    });

    this.syncLines();

    const statusLabel =
      docType === '1.1'
        ? `Εισήχθησαν ${data.items.length} είδη προς τιμολόγηση (1.1)!`
        : docType === '10.1'
        ? `Εισήχθησαν ${data.items.length} είδη παραλαβής (10.1)!`
        : `Εισήχθησαν ${data.items.length} είδη διακίνησης (9.3)!`;

    this.autoSaveStatus.set(statusLabel);
  }

  private mapVatRateToCategory(vatRate: number, isMovementOnly: boolean): number {
    if (isMovementOnly) return 8; // Χωρίς ΦΠΑ (Δελτίο Αποστολής / Παραλαβής)
    if (vatRate === 24) return 1;
    if (vatRate === 13) return 2;
    if (vatRate === 6) return 3;
    if (vatRate === 0) return 7;
    return 1;
  }

  public setSupplierReturnPreset(): void {
    this.invoiceForm.patchValue(
      {
        invoiceType: '9.3',
        series: 'ΕΠΙΣΤΡ',
        movement: {
          vehicleNumber: '',
          movePurpose: 5,
          dispatchDateTime: new Date().toISOString().substring(0, 16),
        },
      },
      { emitEvent: false }
    );

    this.updateMovementDocState('9.3');
    this.updateNextDocumentNumber();
  }

  public async onCustomerSearch(query: string): Promise<void> {
    let clean = (query || '').replace(/\D/g, '');
    if (clean.length === 8) {
      clean = '0' + clean;
    }
    this.customerSearchQuery.set(clean);

    if (clean.length < 2) {
      this.customerResults.set([]);
      return;
    }

    const tenantId = this.auth.currentTenantId() || 'tenant_minimarket';
    const matches = await this.db.searchCustomersForTenant(tenantId, clean);
    this.customerResults.set(matches);
  }

  public selectCustomer(c: LocalCustomerRecord): void {
    const street = (c.address?.street || (c as any).street || '').trim();
    const number = (c.address?.number || (c as any).number || '').trim();
    const postalCode = (c.address?.postalCode || (c as any).postalCode || '').trim();
    const city = (c.address?.city || (c as any).city || '').trim();

    let country = ((c.address as any)?.country || (c as any).country || 'GR').trim().toUpperCase();
    const rawAfm = (c.afm || '').trim();
    if (country === 'GR' && /^[A-Z]{2}/.test(rawAfm)) {
      const prefix = rawAfm.slice(0, 2).toUpperCase();
      if (prefix !== 'EL') {
        country = prefix;
      }
    }

    this.invoiceForm.get('customer')?.patchValue(
      {
        afm: rawAfm,
        legalName: c.legalName || '',
        doy: c.doy ?? '',
        email: c.email ?? '',
        country,
        street,
        number,
        postalCode,
        city,
      },
      { emitEvent: true }
    );

    if (this.isMovementDocument) {
      const movementGroup = this.invoiceForm.get('movement');
      if (movementGroup?.disabled) {
        movementGroup.enable({ emitEvent: false });
      }

      const addressToGroup = this.invoiceForm.get('movement.addressTo');
      if (addressToGroup) {
        if (addressToGroup.disabled) {
          addressToGroup.enable({ emitEvent: false });
        }
        addressToGroup.patchValue(
          { street, number, postalCode, city },
          { emitEvent: true }
        );
        addressToGroup.markAsDirty();
        addressToGroup.updateValueAndValidity({ emitEvent: true });
      }
    }

    this.customerResults.set([]);
    this.customerSearchQuery.set('');
  }

  public async onSearchChange(term: string): Promise<void> {
    this.searchQuery.set(term);
    const clean = term.trim();
    if (clean.length < 2) {
      this.searchResults.set([]);
      return;
    }

    this.isSearching.set(true);
    const tenantId = this.auth.currentTenantId() || 'tenant_minimarket';
    const matches = await this.db.searchProductsForTenant(tenantId, clean);
    this.searchResults.set(matches);
    this.isSearching.set(false);
  }

  public addProductToInvoice(product: Product): void {
    const isDeltio = this.isPureDispatch;

    let vatCategory = 1;
    if (product.taxRate === 13) vatCategory = 2;
    else if (product.taxRate === 6) vatCategory = 3;
    else if (product.taxRate === 0) vatCategory = 7;

    const unitPrice = isDeltio ? 0 : Number(product.price || 0);
    const quantity = 1;
    const netValue = isDeltio ? 0 : Number((unitPrice * quantity).toFixed(2));
    const vatRate = isDeltio ? 0 : product.taxRate ?? 24;
    const vatAmount = isDeltio ? 0 : Number((netValue * (vatRate / 100)).toFixed(2));
    const totalValue = isDeltio ? 0 : Number((netValue + vatAmount).toFixed(2));

    this.linesArray.push(
      this.fb.group({
        description: [product.name, Validators.required],
        quantity: [quantity, [Validators.required, Validators.min(0.01)]],
        unitPrice: [unitPrice, [Validators.required, Validators.min(0)]],
        discountPercentage: [0],
        netValue: [{ value: netValue, disabled: true }],
        vatRateCategory: [isDeltio ? 8 : vatCategory],
        vatAmount: [{ value: vatAmount, disabled: true }],
        totalValue: [{ value: totalValue, disabled: true }],
      })
    );

    this.syncLines();
    this.searchQuery.set('');
    this.searchResults.set([]);
  }

  public async onBarcodeEnter(): Promise<void> {
    const code = this.searchQuery().trim();
    if (!code) return;

    const tenantId = this.auth.currentTenantId() || 'tenant_minimarket';
    const exact = await this.db.searchProductsForTenant(tenantId, code);
    const match = exact.find((p) => p.barcode === code) || exact[0];

    if (match) {
      this.addProductToInvoice(match);
    }
  }

  private updateMovementDocState(type: string | null | undefined): void {
    const docType = String(type || '');
    const isPureMov = PURE_DISPATCH_TYPES.includes(docType);
    const isCombined = Boolean(this.invoiceForm.get('movement.isDeliveryNote')?.value);
    const isMov = isPureMov || docType === '1.2' || isCombined;

    const movementCtrl = this.invoiceForm.get('movement');
    const vehicleCtrl = this.invoiceForm.get('movement.vehicleNumber');

    if (isMov) {
      movementCtrl?.enable({ emitEvent: false });
      if (isPureMov) {
        vehicleCtrl?.setValidators([Validators.required]);
      } else {
        vehicleCtrl?.clearValidators();
      }
    } else {
      movementCtrl?.disable({ emitEvent: false });
      vehicleCtrl?.clearValidators();
    }
    vehicleCtrl?.updateValueAndValidity({ emitEvent: false });
    this.syncLines();
  }

  public seedInitialLine(): void {
    this.linesArray.clear();
    this.addLineItem();
  }

  private saveTimeout?: any;

  private debouncedSave(): void {
    if (this.completedInvoice() || this.autoSaveStatus() === 'Διαβίβαση σε εξέλιξη...') {
      return;
    }
    clearTimeout(this.saveTimeout);
    this.saveTimeout = setTimeout(async () => {
      await this.persistDraft();
      this.autoSaveStatus.set('Αποθηκεύτηκε τοπικά');
    }, 800);
  }

  public async updateNextDocumentNumber(force = false): Promise<void> {
    const tenantId = this.auth.currentTenantId();
    const series = this.invoiceForm.get('series')?.value;
    if (!tenantId || !series) return;

    if (!force && this.currentDraftId() && this.invoiceForm.get('documentNumber')?.dirty) {
      return;
    }

    const nextNumber = await this.db.getNextDocumentNumber(tenantId, series);
    this.invoiceForm.get('documentNumber')?.setValue(nextNumber, { emitEvent: false });
    if (force) {
      this.invoiceForm.get('documentNumber')?.markAsPristine();
    }
  }

  private async persistDraft(): Promise<void> {
    const formVal = this.invoiceForm.getRawValue();
    const totals = this.computedTotals();
    const tenantId = this.auth.currentTenantId() || 'tenant_minimarket';
    const mergedCorrelatedMark = String(
      formVal.correlatedMark || formVal.movement?.correlatedMark || ''
    ).trim();
    const isRetail = RETAIL_TYPES.includes(formVal.invoiceType || '');

    const record: LocalInvoiceRecord = {
      id: this.currentDraftId() || crypto.randomUUID(),
      tenantId,
      series: formVal.series || 'A',
      documentNumber: Number(formVal.documentNumber) || 1,
      issueDate: formVal.issueDate || new Date().toISOString().substring(0, 10),
      invoiceType: formVal.invoiceType || '1.1',
      customerAfm: isRetail ? '' : formVal.customer?.afm || '',
      customerName: isRetail ? 'Πελάτης Λιανικής' : formVal.customer?.legalName || '',
      totalNet: totals.totalNetValue,
      totalVat: totals.totalVatAmount,
      totalGross: totals.totalGrossValue,
      transmissionStatus: 'DRAFT',
      payloadJson: JSON.stringify({
        ...formVal,
        correlatedMark: mergedCorrelatedMark || undefined,
        lines: this.lineItemsSignal(),
      }),
      updatedAt: Date.now(),
      createdAt: Date.now(),
    };

    await this.db.saveDraft(record);
  }

  public async onResetForm(): Promise<void> {
    const currentId = this.currentDraftId();
    if (currentId) {
      await this.db.deleteInvoice(currentId);
    }
    this.currentDraftId.set(crypto.randomUUID());

    const tenantId = this.auth.currentTenantId();
    const settings = tenantId ? await this.db.getSettings(tenantId) : null;
    const s = (settings || {}) as any;

    this.invoiceForm.reset({
      series: s.defaultSeries || 'Α',
      correlatedMark: '',
      documentNumber: 1,
      issueDate: new Date().toISOString().substring(0, 10),
      invoiceType: '1.1',
      notes: s.defaultNotes || '',
      previousBalance: null,
      customer: {
        afm: '',
        legalName: '',
        doy: '',
        email: '',
        street: '',
        number: '',
        postalCode: '',
        city: '',
      },
      movement: {
        isDeliveryNote: false,
        vehicleNumber: '',
        movePurpose: 1,
        correlatedMark: '',
        dispatchDateTime: new Date().toISOString().substring(0, 16),
        addressFrom: {
          street: s.street || s.address?.street || '',
          number: s.number || s.address?.number || '',
          postalCode: s.postalCode || s.address?.postalCode || '',
          city: s.city || s.address?.city || '',
        },
        addressTo: {
          street: '',
          number: '',
          postalCode: '',
          city: '',
        },
      },
    });

    this.linesArray.clear();
    this.seedInitialLine();
    this.updateMovementDocState('1.1');
    this.autoSaveStatus.set('Καθαρίστηκε');
  }

  public addLineItem(): void {
    const isDeltio = this.isPureDispatch;

    const row = this.fb.group({
      description: ['', Validators.required],
      quantity: [1, [Validators.required, Validators.min(0.01)]],
      unitPrice: [0, [Validators.required, Validators.min(0)]],
      measurementUnit: [1, Validators.required],
      discountPercentage: [0],
      netValue: [{ value: 0, disabled: true }],
      vatRateCategory: [isDeltio ? 8 : 1],
      vatAmount: [{ value: 0, disabled: true }],
      totalValue: [{ value: 0, disabled: true }],
    });

    this.linesArray.push(row);
    this.syncLines();
  }

  public removeLineItem(index: number): void {
    if (this.linesArray.length > 1) {
      this.linesArray.removeAt(index);
      this.syncLines();
    }
  }

  public recalculateLine(index: number): void {
    const line = this.linesArray.at(index);
    if (!line) return;

    const qty = Number(line.get('quantity')?.value) || 0;
    const unitPrice = Number(line.get('unitPrice')?.value) || 0;
    const discount = Number(line.get('discountPercentage')?.value) || 0;
    const vatCat = Number(line.get('vatRateCategory')?.value || 1);

    if (this.isPureDispatch) {
      line.patchValue(
        { netValue: 0, vatAmount: 0, totalValue: 0 },
        { emitEvent: false }
      );
      return;
    }

    const grossBeforeDiscount = qty * unitPrice;
    const net = grossBeforeDiscount * (1 - discount / 100);

    let rate = 0.24;
    if (vatCat === 2) rate = 0.13;
    else if (vatCat === 3) rate = 0.06;
    else if (vatCat === 7 || vatCat === 8) rate = 0.0;

    const vat = net * rate;
    const total = net + vat;

    line.patchValue(
      {
        netValue: Number(net.toFixed(2)),
        vatAmount: Number(vat.toFixed(2)),
        totalValue: Number(total.toFixed(2)),
      },
      { emitEvent: false }
    );

    this.recalculateInvoiceTotals();
  }

  public recalculateInvoiceTotals(): void {
    if (this.isPureDispatch) {
      this.invoiceForm.get('totals')?.patchValue(
        { totalNetValue: 0, totalVatAmount: 0, totalGrossValue: 0 },
        { emitEvent: false }
      );
      return;
    }

    const rawLines = this.linesArray.getRawValue() as any[];

    let totalNet = 0;
    let totalVat = 0;

    for (const line of rawLines) {
      const qty = Number(line.quantity) || 0;
      const price = Number(line.unitPrice) || 0;
      const discount = Number(line.discountPercentage) || 0;

      const baseGross = qty * price;
      const net = baseGross - baseGross * (discount / 100);

      const vatCat = Number(line.vatRateCategory) || 1;
      let vatPct = 24;
      if (vatCat === 2) vatPct = 13;
      else if (vatCat === 3) vatPct = 6;
      else if (vatCat === 4) vatPct = 17;
      else if (vatCat === 5) vatPct = 9;
      else if (vatCat === 6) vatPct = 4;
      else if (vatCat === 7 || vatCat === 8) vatPct = 0;

      const vat = (net * vatPct) / 100;

      totalNet += net;
      totalVat += vat;
    }

    const netRounded = Math.round(totalNet * 100) / 100;
    const vatRounded = Math.round(totalVat * 100) / 100;
    const grossRounded = Math.round((netRounded + vatRounded) * 100) / 100;

    this.invoiceForm.get('totals')?.patchValue({
      totalNetValue: netRounded,
      totalVatAmount: vatRounded,
      totalGrossValue: grossRounded,
    });
  }

  private parseGsisAddress(rawAddress: string | null | undefined): {
    street: string;
    number: string;
    postalCode: string;
    city: string;
  } {
    const fallback = { street: '', number: '1', postalCode: '', city: '' };
    if (!rawAddress || typeof rawAddress !== 'string') return fallback;

    const cleaned = rawAddress.trim().replace(/\s+/g, ' ');
    const allZipMatches = [...cleaned.matchAll(/\b(\d{5})\b/g)];
    const zipMatch = allZipMatches.length > 0 ? allZipMatches[allZipMatches.length - 1] : null;

    if (zipMatch && zipMatch.index !== undefined) {
      const postalCode = zipMatch[1];
      let beforeZip = cleaned.substring(0, zipMatch.index).trim();
      beforeZip = beforeZip.replace(/[\-–—.,]+$/, '').trim();

      let afterZip = cleaned.substring(zipMatch.index + 5).replace(/^[\s\-–—.,]+/, '').trim();
      afterZip = afterZip.replace(/[\s\-–—]+(GR|GREECE|ΕΛΛΑΔΑ)$/i, '').trim();

      const numMatch = beforeZip.match(/^(.*?)(?:\s+(\d+[A-Za-z\u0370-\u03ff]*))$/);

      let street = beforeZip;
      let number = '1';

      if (numMatch && numMatch[2]) {
        const candidateNum = numMatch[2].trim();
        if (candidateNum !== '0') {
          street = numMatch[1]?.trim() || beforeZip;
          number = candidateNum;
        } else {
          street = numMatch[1]?.trim() || beforeZip;
        }
      }

      return {
        street: street || beforeZip,
        number: number || '1',
        postalCode,
        city: afterZip || '',
      };
    }

    return {
      street: cleaned,
      number: '1',
      postalCode: '',
      city: '',
    };
  }

  public async triggerGsisLookup(): Promise<void> {
    const afmControl = this.invoiceForm.get('customer.afm');
    let rawAfm = String(afmControl?.value ?? '').replace(/\D/g, '').trim();

    if (rawAfm.length === 8) {
      rawAfm = '0' + rawAfm;
      afmControl?.setValue(rawAfm, { emitEvent: false });
    }

    if (rawAfm.length !== 9 || !isValidGreekAfm(rawAfm)) {
      this.gsisError.set('Παρακαλώ εισάγετε έγκυρο 9-ψήφιο Α.Φ.Μ.');
      afmControl?.markAsTouched();
      return;
    }

    const tenantId = this.auth.currentTenantId() || 'tenant_minimarket';
    const shopSettings = await this.db.getSettings(tenantId);

    if (shopSettings?.afm && rawAfm === String(shopSettings.afm).replace(/\D/g, '').trim()) {
      alert('Το Α.Φ.Μ. αυτό ανήκει στο κατάστημά σας (Εκδότης), όχι σε πελάτη/παραλήπτη.');
      return;
    }

    this.gsisLoading.set(true);
    this.gsisError.set(null);

    this.gsisService
      .lookupAfm(rawAfm)
      .pipe(takeUntil(this.destroy$))
      .subscribe({
        next: (company: GsisCompanyRecord) => {
          this.gsisLoading.set(false);

          if (!company || !company.legalName) {
            this.gsisError.set('Δεν βρέθηκαν στοιχεία στο μητρώο για το συγκεκριμένο Α.Φ.Μ.');
            return;
          }

          if (company.active === false) {
            alert('Προσοχή: Η επιχείρηση με αυτό το Α.Φ.Μ. εμφανίζεται ως ΑΝΕΝΕΡΓΗ / ΔΙΑΚΟΠΕΙΣΑ στο μητρώο!');
          }

          this.populateCustomerForm({
            legalName: company.legalName,
            doy: company.doyDescr || company.doy || '',
            street: company.postalAddress || '',
            number: company.postalAddressNo || '',
            postalCode: company.postalZipCode || '',
            city: company.postalAreaDescription || '',
          });

          this.autoSaveStatus.set(
            company.source === 'LOCAL_CACHE'
              ? 'Ανακτήθηκε από τοπική μνήμη'
              : company.source === 'GSIS'
                ? 'Επαληθεύτηκε από ΑΑΔΕ'
                : 'Επαληθεύτηκε από EU VIES'
          );
        },
        error: (err: any) => {
          this.gsisLoading.set(false);
          const errMsg = err?.message || 'Αδυναμία σύνδεσης με την υπηρεσία μητρώου (GSIS/VIES).';
          this.gsisError.set(errMsg);
        },
      });
  }

  private populateCustomerForm(data: any): void {
    if (!data) return;

    const legalName = (data.legalName || data.name || data.onomasia || '').trim();
    const doy = (data.doyDescr || data.doy || data.doy_descr || '').trim();

    let street = (
      data.postalAddress ||
      data.postal_address ||
      data.street ||
      data.address?.street ||
      ''
    ).trim();

    let number = (
      data.postalAddressNo ||
      data.postal_address_no ||
      data.number ||
      data.address?.number ||
      ''
    ).trim();

    let postalCode = (
      data.postalZipCode ||
      data.postal_zip_code ||
      data.postalCode ||
      data.address?.postalCode ||
      ''
    ).trim();

    let city = (
      data.postalAreaDescription ||
      data.postal_area_description ||
      data.city ||
      data.address?.city ||
      ''
    ).trim();

    if (street && (!postalCode || !city || /\d{5}/.test(street))) {
      const parsed = this.parseGsisAddress(street);
      street = parsed.street || street;
      number = number || parsed.number || '1';
      postalCode = postalCode || parsed.postalCode;
      city = city || parsed.city;
    }

    if (!number) number = '1';

    const customerGroup = this.invoiceForm.get('customer');
    if (customerGroup) {
      customerGroup.patchValue(
        { legalName, doy, street, number, postalCode, city } as any,
        { emitEvent: true }
      );
      customerGroup.markAsDirty();
      customerGroup.updateValueAndValidity({ emitEvent: true });
    }

    if (this.isMovementDocument) {
      const addressTo = this.invoiceForm.get('movement.addressTo');
      if (addressTo) {
        addressTo.patchValue({ street, number, postalCode, city }, { emitEvent: true });
      }
    }
  }

  public async sendToMyData(invoice: LocalInvoiceRecord): Promise<void> {
    try {
      this.autoSaveStatus.set('Διαβίβαση σε εξέλιξη...');

      const tenantId = this.auth.currentTenantId() || 'tenant_minimarket';
      const cleanSeries = (invoice.series || 'DEV').trim().toUpperCase();
      const cleanDocNum = Number(invoice.documentNumber) || 1;
      const isRetail = RETAIL_TYPES.includes(invoice.invoiceType || '');

      let resolvedId: any =
        invoice.id != null ? invoice.id : this.currentDraftId() || null;

      if (!resolvedId) {
        const autoSavedDraft = await this.db.invoices
          .where('tenantId')
          .equals(tenantId)
          .filter(
            (inv: any) =>
              (inv.series || '').trim().toUpperCase() === cleanSeries &&
              Number(inv.documentNumber) === cleanDocNum &&
              !inv.mark &&
              inv.transmissionStatus === 'DRAFT'
          )
          .first();

        resolvedId = autoSavedDraft?.id || crypto.randomUUID();
      }

      const result = await this.fiscalDispatcher.transmit(invoice);

      if (result.success && result.mark) {
        const rawResult = result as any;
        const officialUid: string = result.uid || rawResult.invoiceUid || '';
        const officialQr: string =
          result.qrUrl ??
          (result.mark ? `https://mydataapidev.aade.gr/TimologioQR/QRInfo?q=${result.mark}` : '');

        const formRaw = this.invoiceForm.getRawValue();
        const safeCustomerAfm = isRetail ? '' : invoice.customerAfm || formRaw.customer?.afm || '';
        const safeCustomerName = isRetail
          ? 'Πελάτης Λιανικής'
          : invoice.customerName || formRaw.customer?.legalName || '';

        const existingRecord = await this.db.invoices.get(resolvedId);

        const finalizedInvoice: LocalInvoiceRecord = {
          ...(existingRecord || invoice),
          id: resolvedId,
          tenantId,
          series: cleanSeries,
          documentNumber: cleanDocNum,
          issueDate: invoice.issueDate || new Date().toISOString().split('T')[0],
          invoiceType: invoice.invoiceType || '1.1',
          customerAfm: safeCustomerAfm,
          customerName: safeCustomerName,
          totalNet: Number(invoice.totalNet ?? 0),
          totalVat: Number(invoice.totalVat ?? 0),
          totalGross: Number(invoice.totalGross ?? this.computedTotals().totalGrossValue ?? 0),
          mark: String(result.mark),
          uid: officialUid,
          qrUrl: officialQr,
          providerSignature: result.providerSignature ?? undefined,
          transmissionStatus: 'TRANSMITTED',
          payloadJson:
            invoice.payloadJson ||
            JSON.stringify({
              ...formRaw,
              lines: this.lineItemsSignal(),
            }),
          updatedAt: Date.now(),
        };

        await this.db.invoices.put(finalizedInvoice);

        await this.db.invoices
          .where('tenantId')
          .equals(tenantId)
          .filter(
            (inv: any) =>
              inv.id !== resolvedId &&
              (inv.series || '').trim().toUpperCase() === cleanSeries &&
              Number(inv.documentNumber) === cleanDocNum &&
              !inv.mark &&
              inv.transmissionStatus === 'DRAFT'
          )
          .delete();

        this.invoiceForm.markAsPristine();
        this.autoSaveStatus.set(`Διαβιβάστηκε (MARK: ${result.mark})`);

        this.completedInvoice.set({
          id: String(resolvedId),
          series: finalizedInvoice.series,
          documentNumber: finalizedInvoice.documentNumber,
          mark: String(result.mark),
          grossTotal: finalizedInvoice.totalGross,
          customerName: finalizedInvoice.customerName || '—',
          customerAfm: finalizedInvoice.customerAfm || '—',
          issueDate: finalizedInvoice.issueDate,
          qrUrl: officialQr,
          invoiceType: finalizedInvoice.invoiceType,
          transmissionChannel:
            (result as any).transmissionChannel ||
            (result.providerSignature ? 'PROVIDER_YPAHES' : 'DIRECT_MYDATA'),
        });
      } else {
        await this.db.invoices.update(resolvedId, {
          transmissionStatus: 'FAILED',
          updatedAt: Date.now(),
        });
        this.autoSaveStatus.set(`Αποτυχία: ${result.error || 'Σφάλμα διαβίβασης'}`);
        alert(`Απόρριψη διαβίβασης:\n${result.error || 'Άγνωστο σφάλμα επικύρωσης'}`);
      }
    } catch (err: unknown) {
      console.error('Network or gateway failure during fiscal transmission:', err);
      this.autoSaveStatus.set('Σφάλμα δικτύου κατά την αποστολή');
    }
  }

  public async onPrintCompletedInvoice(): Promise<void> {
    const completed = this.completedInvoice();

    if (!completed) {
      await this.router.navigate(['/invoices']);
      return;
    }

    const targetId = String(completed.id ?? '').trim();
    const targetMark = String(completed.mark ?? '').trim();

    this.completedInvoice.set(null);

    await this.router.navigate(['/invoices'], {
      queryParams: {
        createdId: targetId || targetMark,
        mark: targetMark,
      },
    });
  }

  public async onStartNextInvoice(): Promise<void> {
    this.completedInvoice.set(null);

    const tenantId = this.auth.currentTenantId();
    const series = this.invoiceForm.get('series')?.value || 'ΔΑ';

    this.linesArray.clear();
    this.seedInitialLine();

    this.invoiceForm.get('customer')?.reset();
    this.invoiceForm.get('movement.addressTo')?.reset();
    this.invoiceForm.get('movement.vehicleNumber')?.reset();
    this.invoiceForm.get('movement.correlatedMark')?.reset();
    this.invoiceForm.get('movement.isDeliveryNote')?.setValue(false, { emitEvent: false });
    this.invoiceForm.get('correlatedMark')?.reset();

    if (tenantId) {
      const nextAa = await this.db.getNextDocumentNumber(tenantId, series);
      this.currentDraftId.set(crypto.randomUUID());
      this.invoiceForm.get('documentNumber')?.setValue(nextAa, { emitEvent: false });
    }
  }

  public readonly completedInvoice = signal<{
    id: string | number;
    series: string;
    documentNumber: string | number;
    mark: string;
    grossTotal: number;
    customerName: string;
    customerAfm: string;
    issueDate: string;
    qrUrl?: string;
    invoiceType: string;
    transmissionChannel?: string;
  } | null>(null);

  private syncLines(): void {
    const isDeltio = this.isPureDispatch;
    const docType = String(this.currentDocType || '1.1').trim();

    const isRetailGoods = docType === '11.1' || docType === '11.4';
    const isRetailServices = docType === '11.2';
    const isWholesaleServices = docType === '2.1';
    const isEu = docType === '1.2';

    if (isDeltio) {
      for (let i = 0; i < this.linesArray.length; i++) {
        const row = this.linesArray.at(i);
        row.get('unitPrice')?.setValue(0, { emitEvent: false });
        row.get('discountPercentage')?.setValue(0, { emitEvent: false });
        row.get('netValue')?.setValue(0, { emitEvent: false });
        row.get('vatAmount')?.setValue(0, { emitEvent: false });
        row.get('totalValue')?.setValue(0, { emitEvent: false });
        row.get('vatRateCategory')?.setValue(8, { emitEvent: false });
      }
    }

    const raw = this.linesArray.getRawValue() as any[];
    const items: InvoiceLineItem[] = raw.map((r, i) => {
      const qty = Number(r.quantity) || 1;
      const unitPr = isDeltio ? 0 : Number(r.unitPrice) || 0;
      const discount = Number(r.discountPercentage) || 0;

      const resolvedUnit = String(r.measurementUnit ?? r.unitMeasurement ?? '1');

      let netVal = 0;
      if (!isDeltio) {
        if (Number(r.netValue) > 0) {
          netVal = Number(r.netValue);
        } else {
          const gross = qty * unitPr;
          netVal = Number((gross - gross * (discount / 100)).toFixed(2));
        }
      }

      const vatCat = (isEu ? 7 : Number(r.vatRateCategory) || (isDeltio ? 8 : 1)) as VatRateCategory;
      let vatPct = 24;
      if (vatCat === 2) vatPct = 13;
      else if (vatCat === 3) vatPct = 6;
      else if (vatCat === 4) vatPct = 17;
      else if (vatCat === 5) vatPct = 9;
      else if (vatCat === 6) vatPct = 4;
      else if (vatCat === 7 || vatCat === 8) vatPct = 0;

      const vatAmt = isDeltio ? 0 : Number(((netVal * vatPct) / 100).toFixed(2));
      const totVal = isDeltio ? 0 : Number((netVal + vatAmt).toFixed(2));

      let defaultClassificationCategory = 'category1_1';
      let defaultClassificationType = 'E3_561_001';

      if (isEu) {
        defaultClassificationCategory = 'category1_2';
        defaultClassificationType = 'E3_561_005';
      } else if (isRetailGoods) {
        defaultClassificationCategory = 'category1_1';
        defaultClassificationType = 'E3_561_003';
      } else if (isRetailServices) {
        defaultClassificationCategory = 'category1_3';
        defaultClassificationType = 'E3_561_003';
      } else if (isWholesaleServices) {
        defaultClassificationCategory = 'category1_3';
        defaultClassificationType = 'E3_561_002';
      }

      return {
        id: String(i + 1),
        lineNumber: i + 1,
        sku: r.sku || '',
        description: r.description || '',
        quantity: qty,
        unitMeasurement: resolvedUnit as '1' | '2' | '3',
        measurementUnit: Number(resolvedUnit),
        unitPrice: unitPr,
        discountPercentage: discount,
        netValue: netVal,
        vatRateCategory: vatCat,
        vatExemptionCategory: vatCat === 7 ? (isEu ? 14 : 1) : undefined,
        vatPercentage: vatPct,
        vatAmount: vatAmt,
        totalValue: totVal,
        incomeClassification: isDeltio
          ? {
              classificationCategory: 'category3',
              amount: 0,
            }
          : {
              classificationType: r.incomeClassification?.classificationType || defaultClassificationType,
              classificationCategory:
                r.incomeClassification?.classificationCategory || defaultClassificationCategory,
              amount: netVal,
            },
      } as any;
    });

    this.lineItemsSignal.set(items);
    this.recalculateInvoiceTotals();
  }

  public async onSaveAndSubmit(): Promise<void> {
    if (this.invoiceForm.invalid) {
      this.invoiceForm.markAllAsTouched();
      this.checkFormValidity();
      alert('Παρακαλώ συμπληρώστε τα υποχρεωτικά πεδία (Σειρά, Αριθμός, Ημερομηνία, Α.Φ.Μ., Επωνυμία).');
      return;
    }

    this.syncLines();
    const currentLines = this.lineItemsSignal();

    const totalNet = currentLines.reduce((acc, item) => acc + (item.netValue || 0), 0);
    const totalVat = currentLines.reduce((acc, item) => acc + (item.vatAmount || 0), 0);
    const totalGross = currentLines.reduce((acc, item) => acc + (item.totalValue || 0), 0);

    const formRaw = this.invoiceForm.getRawValue();
    const docType = formRaw.invoiceType || '1.1';
    const isMovementOnly = PURE_DISPATCH_TYPES.includes(docType);
    const isRetail = RETAIL_TYPES.includes(docType);

    if (!isMovementOnly && totalGross <= 0) {
      alert('Τα εμπορικά παραστατικά δεν μπορούν να εκδοθούν με μηδενική αξία (0.00 €).');
      return;
    }

    const mergedCorrelatedMark = String(
      formRaw.correlatedMark || formRaw.movement?.correlatedMark || ''
    ).trim();

    if (['5.1', '10.1', '11.4'].includes(docType) && !mergedCorrelatedMark) {
      alert(`Ο τύπος ${docType} απαιτεί υποχρεωτικά το Σχετιζόμενο MARK του αρχικού παραστατικού.`);
      return;
    }

    const invoiceRecord: LocalInvoiceRecord = {
      id: this.currentDraftId() || crypto.randomUUID(),
      tenantId: this.auth.currentTenantId() || 'tenant_minimarket',
      series: formRaw.series || 'DEV',
      documentNumber: Number(formRaw.documentNumber) || 1,
      issueDate: formRaw.issueDate || new Date().toISOString().split('T')[0],
      invoiceType: docType,
      customerAfm: isRetail ? '' : formRaw.customer?.afm || '',
      customerName: isRetail ? 'Πελάτης Λιανικής' : formRaw.customer?.legalName || '',
      totalNet: isMovementOnly ? 0 : Number(totalNet.toFixed(2)),
      totalVat: isMovementOnly ? 0 : Number(totalVat.toFixed(2)),
      totalGross: isMovementOnly ? 0 : Number(totalGross.toFixed(2)),
      transmissionStatus: 'DRAFT',
      payloadJson: JSON.stringify({
        ...formRaw,
        correlatedMark: mergedCorrelatedMark || undefined,
        lines: currentLines,
      }),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    await this.db.invoices.put(invoiceRecord);
    await this.sendToMyData(invoiceRecord);
  }

  public onMovePurposeChange(event: Event): void {
    const selectElem = event.target as HTMLSelectElement;
    const purpose = Number(selectElem.value);
    this.invoiceForm.get('movement.movePurpose')?.setValue(purpose, { emitEvent: false });
  }

  private updateCustomerValidation(type: string | null | undefined): void {
    const afmCtrl = this.invoiceForm.get('customer.afm');
    const nameCtrl = this.invoiceForm.get('customer.legalName');
    const docType = String(type || '');

    const isRetail = RETAIL_TYPES.includes(docType);
    const isPureMovement = PURE_DISPATCH_TYPES.includes(docType);

    if (isRetail || isPureMovement) {
      afmCtrl?.clearValidators();
      nameCtrl?.clearValidators();
    } else {
      afmCtrl?.setValidators([Validators.required, greekAfmValidator()]);
      nameCtrl?.setValidators([Validators.required]);
    }

    afmCtrl?.updateValueAndValidity({ emitEvent: false });
    nameCtrl?.updateValueAndValidity({ emitEvent: false });
  }

  private readonly selectedTypeCode = toSignal(
    this.invoiceForm.get('invoiceType')!.valueChanges,
    { initialValue: this.invoiceForm.get('invoiceType')?.value || '1.1' }
  );

  public readonly currentTypeGuide = computed<InvoiceTypeGuide>(() => {
    const code = this.selectedTypeCode() || '1.1';
    return INVOICE_TYPE_GUIDES[code] || INVOICE_TYPE_GUIDES['1.1'];
  });

  public toggleTypeInfo(): void {
    this.showTypeInfo.update((v) => !v);
  }

  private async handleInvoiceTypeDefaults(docType: string): Promise<void> {
    const currentTenantId = this.auth.currentTenantId();
    const myBusiness: any = currentTenantId ? await this.db.getSettings(currentTenantId) : null;

    const issuerStreet = myBusiness?.street || myBusiness?.address?.street || 'ΔΙΑΝΟΜΗ';
    const issuerNumber = myBusiness?.number || myBusiness?.address?.number || '1';
    const issuerZip = myBusiness?.postalCode || myBusiness?.address?.postalCode || '11522';
    const issuerCity = myBusiness?.city || myBusiness?.address?.city || 'ΑΘΗΝΑ';
    const tenantDefaultSeries = myBusiness?.defaultSeries || 'Α';
    const nowIsoDatePrefix = new Date().toISOString().substring(0, 16);

    switch (docType) {
      case '9.2':
        this.invoiceForm.patchValue(
          {
            customer: {
              afm: '000000000',
              legalName: 'ΣΥΓΚΕΝΤΡΩΤΙΚΗ ΔΙΑΚΙΝΗΣΗ',
              country: 'GR',
              street: issuerStreet,
              number: issuerNumber,
              postalCode: issuerZip,
              city: issuerCity,
            },
            series: 'ΣΔ',
            movement: {
              movePurpose: 8,
              dispatchDateTime: nowIsoDatePrefix,
            },
          },
          { emitEvent: false }
        );
        break;

      case '9.1':
        this.invoiceForm.patchValue(
          {
            series: 'ΔΑ',
            movement: {
              movePurpose: 1,
              dispatchDateTime: nowIsoDatePrefix,
            },
          },
          { emitEvent: false }
        );
        break;

      case '9.3':
        this.invoiceForm.patchValue(
          {
            series: 'ΔΕ',
            movement: {
              movePurpose: 1,
              dispatchDateTime: nowIsoDatePrefix,
            },
          },
          { emitEvent: false }
        );
        break;

      case '10.1':
      case '10.2':
        this.invoiceForm.patchValue(
          {
            series: 'ΔΠΠ',
            movement: {
              movePurpose: 5,
              dispatchDateTime: nowIsoDatePrefix,
            },
          },
          { emitEvent: false }
        );
        break;

      case '5.1':
      case '5.2':
        this.invoiceForm.patchValue(
          {
            series: 'ΠΤ',
          },
          { emitEvent: false }
        );
        break;

      case '11.1':
        this.invoiceForm.patchValue(
          {
            series: 'ΑΛΠ',
            customer: {
              afm: '',
              legalName: 'Πελάτης Λιανικής',
              country: 'GR',
            },
          },
          { emitEvent: false }
        );
        break;

      case '11.2':
        this.invoiceForm.patchValue(
          {
            series: 'ΑΠΥ',
            customer: {
              afm: '',
              legalName: 'Πελάτης Λιανικής',
              country: 'GR',
            },
          },
          { emitEvent: false }
        );
        break;

      case '11.4':
        this.invoiceForm.patchValue(
          {
            series: 'ΠΣΛ',
            customer: {
              afm: '',
              legalName: 'Πελάτης Λιανικής',
              country: 'GR',
            },
          },
          { emitEvent: false }
        );
        break;

      case '1.2':
        this.invoiceForm.patchValue(
          {
            series: 'ΤΕΠ',
            customer: {
              country: 'DE',
            },
          },
          { emitEvent: false }
        );
        break;

      case '2.1':
        this.invoiceForm.patchValue(
          {
            series: 'ΤΠΥ',
          },
          { emitEvent: false }
        );
        break;

      case '1.1':
      default:
        if (this.invoiceForm.get('customer.afm')?.value === '000000000') {
          this.invoiceForm.patchValue(
            {
              customer: {
                afm: '',
                legalName: '',
                street: '',
                number: '',
                postalCode: '',
                city: '',
              },
            },
            { emitEvent: false }
          );
        }
        this.invoiceForm.patchValue(
          {
            series: tenantDefaultSeries || 'Α',
          },
          { emitEvent: false }
        );
        break;
    }
  }

  public goToArchive(id: string | number, mark: string | number): void {
    this.completedInvoice.set(null);
    this.router.navigate(['/invoices'], {
      queryParams: { createdId: String(id), mark: String(mark) },
    });
  }
}