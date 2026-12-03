import {
  Component,
  ChangeDetectionStrategy,
  signal,
  computed,
  inject,
  OnInit,
  OnDestroy,
} from '@angular/core';
import { CommonModule, DOCUMENT } from '@angular/common';
import { Meta, DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import { AuthTenantService } from '../../core/services/auth-tenant.service';

interface HelpItem {
  id: string;
  category: 'INVOICES' | 'DISPATCH' | 'MYDATA' | 'SERVICES';
  badge?: string;
  question: string;
  answer: string;
  tips?: string[];
}

@Component({
  selector: 'maranth-help',
  standalone: true,
  imports: [CommonModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <!-- Public Guest Top Bar (Hidden on print & when logged in) -->
    @if (!auth.isAuthenticated()) {
      <header class="print:hidden sticky top-0 z-40 w-full bg-slate-950 text-white border-b border-slate-800 shadow-md">
        <div class="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <a routerLink="/login" class="flex items-center gap-2.5">
            <div class="w-8 h-8 rounded-lg bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center font-black text-white text-sm">
              M
            </div>
            <span class="font-black text-sm tracking-tight uppercase">Maranth Hub ERP</span>
          </a>

          <div class="flex items-center gap-2">
            <a
              routerLink="/login"
              [queryParams]="{ demo: 'true' }"
              class="px-3.5 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm transition"
            >
              ⚡ Δωρεάν Live Demo
            </a>
            <a
              routerLink="/login"
              class="hidden sm:inline-flex px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 transition"
            >
              Σύνδεση
            </a>
          </div>
        </div>
      </header>
    }

    <div class="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6 print:py-2">
      <!-- Header -->
      <div class="bg-slate-950 text-white rounded-2xl p-6 sm:p-8 border border-slate-800 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div class="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-blue-500/15 border border-blue-500/30 text-blue-300 text-[11px] font-bold uppercase tracking-wider mb-2">
            <span>📘</span>
            <span>Κέντρο Βοήθειας &amp; Κανονιστικός Οδηγός v2.0.2</span>
          </div>
          <h1 class="text-xl sm:text-2xl font-black tracking-tight">
            Ηλεκτρονική Τιμολόγηση, Πάροχος (ΥΠΑΗΕΣ), Ψηφιακή Διακίνηση &amp; myDATA
          </h1>
          <p class="text-xs sm:text-sm text-slate-400 mt-1 max-w-2xl">
            Τι ισχύει έως 31/01/2027 και από 01/02/2027 με την υποχρεωτική B2B τιμολόγηση, πώς συνδέεται ο υπάρχων Πάροχός σας και πώς εκδίδετε παραστατικά με ένα κλικ.
          </p>
        </div>

        <div class="print:hidden flex items-center gap-2 shrink-0">
          <button
            type="button"
            (click)="printGuide()"
            class="inline-flex items-center justify-center gap-1.5 h-10 px-3.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition cursor-pointer"
          >
            <span>🖨️</span>
            <span>Εκτύπωση Οδηγού</span>
          </button>

          @if (auth.isAuthenticated()) {
            <a
              routerLink="/invoices/new"
              class="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white shadow-sm transition"
            >
              <span>⚡</span>
              <span>Έκδοση Παραστατικού</span>
            </a>
          } @else {
            <a
              routerLink="/login"
              [queryParams]="{ demo: 'true' }"
              class="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm transition"
            >
              <span>⚡</span>
              <span>Δοκιμάστε Ζωντανά</span>
            </a>
          }
        </div>
      </div>

      <!-- EXECUTIVE ENTRY BRIEFING: AADE LAW, PROVIDER & WHO WE SERVE -->
      <section class="bg-white rounded-2xl border border-slate-200/90 shadow-2xs p-6 sm:p-7 space-y-6 break-inside-avoid">
        <div class="border-b border-slate-100 pb-4">
          <span class="text-[11px] font-bold uppercase tracking-wider text-indigo-600">
            Εισαγωγική Ανάλυση &amp; Νομοθετικό Πλαίσιο ΑΑΔΕ (Α.1128/2025 &amp; myDATA v2.0.2)
          </span>
          <h2 class="text-lg font-extrabold text-slate-900 mt-0.5">
            Υποχρεωτική Ηλεκτρονική Τιμολόγηση B2B, Πάροχοι (ΥΠΑΗΕΣ) &amp; Ψηφιακή Διακίνηση
          </h2>
          <p class="text-xs text-slate-600 mt-1.5 leading-relaxed">
            Η μεταβατική περίοδος σταδιακής προσαρμογής για τις επιχειρήσεις της Β΄ περιόδου (02/11/2026 – <strong>31/01/2027</strong>) λήγει στις 31 Ιανουαρίου 2027. Από <strong>01/02/2027</strong>, κάθε εγχώριο τιμολόγιο B2B (<strong>1.1 &amp; 2.1</strong>) και εξαγωγής τρίτων χωρών (1.3) εκδίδεται υποχρεωτικά μέσω <strong>Αδειοδοτημένου Παρόχου (ΥΠΑΗΕΣ)</strong> ή του timologio της ΑΑΔΕ με άμεσο <strong>ΜΑΡΚ</strong> και επαληθεύσιμο <strong>QR Code</strong>. Το Maranth Hub συνδέεται με το AADE myDATA και με τον υπάρχοντα Πάροχό σας μέσω API, χωρίς αγορά φυσικού ΦΗΜ ή διπλοεγγραφές.
          </p>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div class="p-4 rounded-xl bg-amber-50/70 border border-amber-200/80 space-y-2">
            <div class="flex items-center gap-2 font-bold text-amber-950 text-sm">
              <span>⚖️</span>
              <span>Τι Αλλάζει (31/01/2027)</span>
            </div>
            <ul class="space-y-1.5 text-amber-900/90 leading-relaxed">
              <li>• <strong>Λήξη Μεταβατικής Περιόδου (31/01/2027):</strong> Από 01/02/2027 τα τιμολόγια χονδρικής &amp; υπηρεσιών B2B (1.1 &amp; 2.1) διαβιβάζονται αποκλειστικά μέσω Πιστοποιημένου Παρόχου (ΥΠΑΗΕΣ) ή timologio ΑΑΔΕ με ΜΑΡΚ &amp; QR Code.</li>
              <li>• <strong>Ψηφιακή Διακίνηση Β΄ Φάση (01/01/2027):</strong> Υποχρεωτική έκδοση Δελτίων Αποστολής (9.3) και Δελτίων Ποσοτικής Παραλαβής (10.1, 10.2) με στοιχεία οχήματος, τόπου φόρτωσης &amp; σήμανση QR.</li>
              <li>• <strong>Εξαίρεση ΕΕ (1.2):</strong> Οι ενδοκοινοτικές παραδόσεις προς ΕΕ παραμένουν προαιρετικές για Πάροχο.</li>
            </ul>
          </div>

          <div class="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200/80 space-y-2">
            <div class="flex items-center gap-2 font-bold text-emerald-950 text-sm">
              <span>🛡️</span>
              <span>Τι Καλύπτουμε Ήδη Πλήρως</span>
            </div>
            <ul class="space-y-1.5 text-emerald-900/90 leading-relaxed">
              <li>• <strong>Σύνδεση με τον Υπάρχοντα Πάροχό σας:</strong> Διατηρείτε τον Πάροχο (ΥΠΑΗΕΣ) που ήδη πληρώνετε — το Maranth Hub στέλνει αυτόματα τα παραστατικά μέσω API για ΜΑΡΚ &amp; QR.</li>
              <li>• <strong>Όλοι οι Τύποι myDATA v2.0.2:</strong> B2B Ελλάδας (1.1 &amp; 2.1), ΕΕ (1.2), Πιστωτικά (5.1, 5.2, 11.4), Λιανική (11.1/11.2) και Διακίνηση / Παραλαβή (9.3, 10.1, 10.2).</li>
              <li>• <strong>Αυτόματος Έλεγχος ΑΦΜ &amp; Εκτύπωση:</strong> Ανάκτηση στοιχείων από ΑΑΔΕ (RgWsPublic2) &amp; EU VIES, έτοιμος τιμοκατάλογος/πελατολόγιο και εκτύπωση Α4 / 80mm με QR.</li>
            </ul>
          </div>

          <div class="p-4 rounded-xl bg-indigo-50/70 border border-indigo-200/80 space-y-2">
            <div class="flex items-center gap-2 font-bold text-indigo-950 text-sm">
              <span>🏢</span>
              <span>Σε Ποιους Απευθύνεται</span>
            </div>
            <ul class="space-y-1.5 text-indigo-900/90 leading-relaxed">
              <li>• <strong>Χονδρικό Εμπόριο &amp; Ελεύθεροι Επαγγελματίες:</strong> Γρήγορη έκδοση Τιμολογίου Πώλησης (1.1), Τιμολογίου–Δελτίου Αποστολής &amp; Παροχής Υπηρεσιών (2.1) χωρίς αναμονές web portal.</li>
              <li>• <strong>Διανομές, Αποθήκες &amp; Επιστροφές:</strong> Ψηφιακά Δελτία Αποστολής (9.3) και Δελτία Ποσοτικής Παραλαβής (10.1 / 10.2) σε δευτερόλεπτα.</li>
              <li>• <strong>Λιανική, Mini Market &amp; ΕΕ (1.2):</strong> Έκδοση αποδείξεων 80mm / Α4, προαιρετική παραλαβή καλαθιού από το Market POS και αυτόματο ΦΠΑ 0% για ΕΕ.</li>
            </ul>
          </div>
        </div>
      </section>

      <!-- Compact Video Demo: VAT/AFM Lookup & QR Invoices (Hidden on Print) -->
      <section class="print:hidden bg-slate-950 text-white rounded-2xl border border-slate-800 p-5 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
        <div class="lg:col-span-5 space-y-2">
          <span class="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold uppercase tracking-wider">
            🎬 Σύντομο Βίντεο Επίδειξης
          </span>
          <h2 class="text-base sm:text-lg font-extrabold leading-snug">
            Αναζήτηση ΑΦΜ (ΑΑΔΕ) &amp; Έκδοση Τιμολογίου με QR Code
          </h2>
          <p class="text-xs text-slate-400 leading-relaxed">
            Δείτε πώς εντοπίζονται αυτόματα τα στοιχεία πελάτη από το 9-ψήφιο ΑΦΜ και πώς εκδίδονται παραστατικά με ΜΑΡΚ &amp; QR Code επαλήθευσης.
          </p>
        </div>

        <div class="lg:col-span-7">
          <div class="relative w-full aspect-video rounded-xl overflow-hidden border border-slate-800 bg-slate-900">
            <iframe
              [src]="demoReelUrl"
              title="Αναζήτηση ΑΦΜ και έκδοση τιμολογίου με QR Code"
              class="absolute inset-0 w-full h-full border-0 overflow-hidden"
              loading="lazy"
              referrerpolicy="strict-origin-when-cross-origin"
              allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"
              allowfullscreen="true"
            ></iframe>
          </div>
        </div>
      </section>

      <!-- Search & Category Filter Bar (Hidden on Print) -->
      <div class="print:hidden bg-white p-4 rounded-2xl border border-slate-200/80 shadow-2xs space-y-3">
        <div class="relative">
          <span class="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm">🔍</span>
          <input
            type="text"
            [value]="searchQuery()"
            (input)="onSearch($event)"
            placeholder="Αναζήτηση σε ερωτήσεις & οδηγίες (π.χ. Πάροχος, ΥΠΑΗΕΣ, 31/01/2027, 1.1, 1.2, 5.1, 9.3, 10.1, 11.4, QR)..."
            class="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-xs font-medium text-slate-800 focus:bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
          />
        </div>

        <div class="flex flex-wrap items-center gap-2 text-xs">
          @for (cat of categories; track cat.key) {
            <button
              type="button"
              (click)="selectedCategory.set(cat.key)"
              [class]="selectedCategory() === cat.key
                ? 'px-3 py-1.5 rounded-lg font-bold bg-slate-900 text-white shadow-2xs transition cursor-pointer'
                : 'px-3 py-1.5 rounded-lg font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200/70 transition cursor-pointer'"
            >
              {{ cat.label }}
            </button>
          }
        </div>
      </div>

      <!-- Detailed FAQ & Reference Cards -->
      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        @for (item of filteredItems(); track item.id) {
          <article class="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-2xs flex flex-col justify-between space-y-3 hover:border-indigo-200 transition break-inside-avoid">
            <div class="space-y-2">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                  {{ categoryLabel(item.category) }}
                </span>
                @if (item.badge) {
                  <span class="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                    {{ item.badge }}
                  </span>
                }
              </div>

              <h2 class="text-sm font-bold text-slate-900 leading-snug">
                {{ item.question }}
              </h2>

              <p class="text-xs text-slate-600 leading-relaxed">
                {{ item.answer }}
              </p>
            </div>

            @if (item.tips?.length) {
              <ul class="pt-2 border-t border-slate-100 space-y-1">
                @for (tip of item.tips; track tip) {
                  <li class="text-[11px] text-slate-500 flex items-start gap-1.5">
                    <span class="text-emerald-600 font-bold">✓</span>
                    <span>{{ tip }}</span>
                  </li>
                }
              </ul>
            }
          </article>
        } @empty {
          <div class="md:col-span-2 bg-white p-8 rounded-2xl border border-slate-200 text-center space-y-2">
            <p class="text-sm font-bold text-slate-800">Δεν βρέθηκαν αποτελέσματα για «{{ searchQuery() }}»</p>
            <p class="text-xs text-slate-500">Δοκιμάστε διαφορετικό όρο αναζήτησης ή επιλέξτε «Όλα τα Θέματα».</p>
          </div>
        }
      </div>
    </div>
  `,
})
export class HelpComponent implements OnInit, OnDestroy {
  public readonly auth = inject(AuthTenantService);
  private readonly meta = inject(Meta);
  private readonly doc = inject(DOCUMENT);
  private readonly sanitizer = inject(DomSanitizer);
  private schemaScriptEl: HTMLScriptElement | null = null;

  public readonly demoReelUrl: SafeResourceUrl = this.sanitizer.bypassSecurityTrustResourceUrl(
    'https://www.facebook.com/plugins/video.php?height=314&href=https%3A%2F%2Fwww.facebook.com%2Freel%2F2129272761286335%2F&show_text=false&width=560&t=0'
  );

  public readonly searchQuery = signal<string>('');
  public readonly selectedCategory = signal<'ALL' | HelpItem['category']>('ALL');

  public readonly categories: Array<{ key: 'ALL' | HelpItem['category']; label: string }> = [
    { key: 'ALL', label: 'Όλα τα Θέματα' },
    { key: 'MYDATA', label: 'Πάροχος (ΥΠΑΗΕΣ) & myDATA' },
    { key: 'INVOICES', label: 'Τιμολόγια, Πιστωτικά & Λιανική' },
    { key: 'DISPATCH', label: 'Ψηφιακή Διακίνηση (9.3, 10.1, 10.2)' },
    { key: 'SERVICES', label: 'Ταχύτητα, Εκτύπωση & Υπηρεσίες' },
  ];

  private readonly items: HelpItem[] = [
    {
      id: 'provider-existing',
      category: 'MYDATA',
      badge: 'Πάροχος ΥΠΑΗΕΣ',
      question: 'Έχω ήδη Πάροχο Ηλεκτρονικής Τιμολόγησης (ΥΠΑΗΕΣ). Χρειάζεται να τον αλλάξω;',
      answer: 'Όχι. Διατηρείτε κανονικά τον Πάροχο που ήδη πληρώνετε. Το Maranth Hub συνδέεται απευθείας μέσω API με τον Πάροχό σας, λαμβάνει αυτόματα ΜΑΡΚ, UID, ψηφιακή υπογραφή Παρόχου και QR Code και ενημερώνει σε πραγματικό χρόνο το myDATA και τον λογιστή σας.',
      tips: [
        'Δεν απαιτείται αγορά ή συντήρηση φυσικού φορολογικού μηχανισμού (ΦΗΜ).',
        'Αποφεύγετε να πληκτρολογείτε τα ίδια στοιχεία πελατών και ειδών κάθε φορά στο web portal του Παρόχου.',
      ],
    },
    {
      id: 'mandatory-b2b-provider',
      category: 'MYDATA',
      badge: 'Προθεσμία 31/01/2027',
      question: 'Τι ισχύει έως 31/01/2027 και τι αλλάζει από 01/02/2027 στα τιμολόγια B2B (1.1 & 2.1);',
      answer: 'Για επιχειρήσεις με τζίρο άνω του 1.000.000 € η υποχρέωση ισχύει ήδη από 02/03/2026, ενώ για τις λοιπές επιχειρήσεις η μεταβατική περίοδος (02/11/2026 – 31/01/2027) λήγει στις 31/01/2027. Από 01/02/2027 η έκδοση εγχώριων τιμολογίων B2B (1.1 & 2.1) και εξαγωγών τρίτων χωρών γίνεται υποχρεωτικά μέσω Αδειοδοτημένου Παρόχου (ΥΠΑΗΕΣ) ή του timologio της ΑΑΔΕ (ενώ τα 1.2 ΕΕ παραμένουν προαιρετικά).',
      tips: [
        'Υποβάλετε έγκαιρα τη Δήλωση Έναρξης Ηλεκτρονικής Έκδοσης Στοιχείων μέσω του Παρόχου σας.',
        'Άμεση εκτύπωση σε A4 ή θερμικό 80mm με το επίσημο QR Code του Παρόχου/ΑΑΔΕ.',
      ],
    },
    {
      id: 'srv-catalog-speed',
      category: 'SERVICES',
      badge: 'Local-First & POS',
      question: 'Γιατί να εκδίδω τιμολόγια από το Maranth Hub αντί για το απλό web portal του Παρόχου;',
      answer: 'Το portal ενός Παρόχου είναι μια αργή web φόρμα καταχώρισης. Το Maranth Hub αποθηκεύει τοπικά (IndexedDB) τον τιμοκατάλογο ειδών, το πελατολόγιο και το αρχείο παραστατικών για ακαριαία έκδοση, ενώ συνδέεται προαιρετικά και με το Maranth Market POS για μεταφορά καλαθιού με 1 κλικ.',
      tips: [
        'Αυτόματη συμπλήρωση στοιχείων πελάτη με αναζήτηση 9-ψήφιου ΑΦΜ (GSIS / ΑΑΔΕ).',
        'Λειτουργία Local-First για μηδενικές καθυστερήσεις ακόμα και με ασθενές internet.',
      ],
    },
    {
      id: 'disp-mandatory-digital',
      category: 'DISPATCH',
      badge: 'Β΄ Φάση 01/01/2027',
      question: 'Πώς καλύπτω την Ψηφιακή Διακίνηση Αγαθών (9.3, 10.1, 10.2) χωρίς πολύπλοκο ERP;',
      answer: 'Από 01/01/2027 ενεργοποιείται καθολικά η Β΄ φάση ψηφιακής διακίνησης. Το Maranth Hub εκδίδει Ψηφιακά Δελτία Αποστολής (9.3) πριν την αναχώρηση του οχήματος με ΑΦΜ παραλήπτη, τόπο φόρτωσης/προορισμού, αριθμό κυκλοφορίας, σκοπό διακίνησης και QR Code, καθώς και Δελτία Ποσοτικής Παραλαβής (10.1 / 10.2) κατά την παραλαβή αποθεμάτων.',
      tips: [
        'Υποστηρίζεται αυτόνομο Δελτίο Αποστολής (9.3), Συνδυασμένο Τιμολόγιο–Δελτίο Αποστολής (1.1) και Δελτία Παραλαβής (10.1, 10.2).',
        'Συσχέτιση με προγενέστερο ΜΑΡΚ με ένα κλικ.',
      ],
    },
    {
      id: 'inv-1-1-2-1',
      category: 'INVOICES',
      badge: 'Τύποι 1.1 & 2.1',
      question: 'Πότε εκδίδω Τιμολόγιο Πώλησης (1.1) και πότε Παροχής Υπηρεσιών (2.1);',
      answer: 'Το 1.1 χρησιμοποιείται για πωλήσεις αγαθών B2B εντός Ελλάδας (με δυνατότητα ενεργοποίησης «Συνδυασμένου Τιμολογίου – Δελτίου Αποστολής»), ενώ το 2.1 χρησιμοποιείται για παροχή υπηρεσιών B2B προς ελληνικές επιχειρήσεις/επαγγελματίες με κανονικούς συντελεστές ΦΠΑ (24%, 13%, 6%).',
      tips: [
        'Υποχρεωτικό 9-ψήφιο ΑΦΜ λήπτη.',
        'Χρησιμοποιήστε το κουμπί «Εύρεση ΑΑΔΕ» για αυτόματη συμπλήρωση επωνυμίας, ΔΟΥ και διεύθυνσης.',
      ],
    },
    {
      id: 'inv-1-2',
      category: 'INVOICES',
      badge: 'Τύπος 1.2',
      question: 'Πότε εκδίδω Τιμολόγιο Πώλησης / Ενδοκοινοτικές Παραδόσεις (1.2);',
      answer: 'Εκδίδεται για πωλήσεις αγαθών B2B προς επιχειρήσεις εγκατεστημένες σε άλλο κράτος-μέλος της Ευρωπαϊκής Ένωσης (εκτός Ελλάδας), με απαλλαγή ΦΠΑ (0% — Άρθρο 28 Κώδικα ΦΠΑ / Κωδικός απαλλαγής 14).',
      tips: [
        'Επιλέξτε τη χώρα προορισμού (ΕΕ) — το σύστημα ρυθμίζει αυτόματα τον ΦΠΑ σε 0% με αιτία απαλλαγής 14.',
        'Επαληθεύστε το κοινοτικό ΑΦΜ του πελάτη μέσω EU VIES πριν την έκδοση.',
      ],
    },
    {
      id: 'inv-credit-5-1-11-4',
      category: 'INVOICES',
      badge: 'Τύποι 5.1, 5.2 & 11.4',
      question: 'Πότε εκδίδω Πιστωτικό Τιμολόγιο (5.1 / 5.2) ή Πιστωτικό Στοιχείο Λιανικής (11.4);',
      answer: 'Εκδίδονται για επιστροφές αγαθών, εκπτώσεις ή διόρθωση αξιών. Το 5.1 αφορά συναλλαγές χονδρικής (B2B) και συσχετίζεται υποχρεωτικά με το ΜΑΡΚ του αρχικού τιμολογίου, το 5.2 αφορά μη συσχετιζόμενο πιστωτικό B2B (π.χ. ετήσιες εκπτώσεις τζίρου), ενώ το 11.4 αφορά επιστροφές/διορθώσεις λιανικής (B2C) με συσχέτιση αρχικού ΜΑΡΚ.',
      tips: [
        'Στα 5.1 και 11.4 συμπληρώστε υποχρεωτικά το «Σχετιζόμενο MARK» του αρχικού παραστατικού.',
        'Για παραστατικά που έχουν εκδοθεί μέσω Παρόχου (ΥΠΑΗΕΣ), η διόρθωση/αντιλογισμός γίνεται πάντα με έκδοση Πιστωτικού (5.1 ή 11.4).',
      ],
    },
    {
      id: 'inv-retail',
      category: 'INVOICES',
      badge: 'Τύποι 11.1 & 11.2',
      question: 'Ποια η διαφορά μεταξύ ΑΛΠ (11.1) και ΑΠΥ (11.2);',
      answer: 'Αφορούν πωλήσεις λιανικής προς ιδιώτες καταναλωτές (B2C) χωρίς απαίτηση ΑΦΜ πελάτη. Το 11.1 χρησιμοποιείται για πώληση φυσικών αγαθών, ενώ το 11.2 για παροχή υπηρεσιών.',
      tips: [
        'Υποστηρίζεται άμεση εκτύπωση θερμικής απόδειξης 80mm ή κλασικού Α4 με QR επαλήθευσης Παρόχου / ΑΑΔΕ.',
      ],
    },
    {
      id: 'disp-9-3-details',
      category: 'DISPATCH',
      badge: 'Τύπος 9.3',
      question: 'Πότε εκδίδω Δελτίο Αποστολής (9.3) και τι στοιχεία απαιτεί;',
      answer: 'Το 9.3 συνοδεύει κάθε διακίνηση αγαθών (πώληση προς τιμολόγηση, ενδοδιακίνηση μεταξύ εγκαταστάσεων, δειγματισμό, επιστροφή σε προμηθευτή κ.λπ.) χωρίς οικονομική αξία (0,00 €). Απαιτεί αριθμό κυκλοφορίας οχήματος, σκοπό διακίνησης, ημερομηνία/ώρα έναρξης, τόπο φόρτωσης και τόπο προορισμού.',
      tips: [
        'Διαβιβάζεται στην ΑΑΔΕ πριν την έναρξη της διακίνησης ώστε το QR Code να είναι διαθέσιμο σε τυχόν οδικό έλεγχο.',
      ],
    },
    {
      id: 'disp-10-1-10-2',
      category: 'DISPATCH',
      badge: 'Τύποι 10.1 & 10.2',
      question: 'Τι είναι το Δελτίο Ποσοτικής Παραλαβής (10.1 & 10.2);',
      answer: 'Εκδίδεται από τον παραλήπτη μετά την ολοκλήρωση της παραλαβής αποθεμάτων για την ποσοτική καταγραφή τους (μηδενική αξία). Το 10.1 συσχετίζεται υποχρεωτικά με το ΜΑΡΚ του παραστατικού διακίνησης του αποστολέα, ενώ το 10.2 εκδίδεται όταν δεν υπάρχει συσχετιζόμενο ΜΑΡΚ (π.χ. παραλαβή από αλλοδαπή ή μη υπόχρεο).',
      tips: [
        'Δεν χρησιμοποιείται ως συνοδευτικό έγγραφο κατά τη μεταφορά, αλλά για την επιβεβαίωση παραλαβής στην αποθήκη.',
      ],
    },
    {
      id: 'env-modes',
      category: 'MYDATA',
      badge: '3 Λειτουργίες',
      question: 'Ποια η διαφορά μεταξύ Offline Demo, Sandbox και Production;',
      answer: 'Στις Ρυθμίσεις επιλέγετε τον τρόπο λειτουργίας: Offline Demo (τοπική αποθήκευση χωρίς εξωτερικές κλήσεις), Sandbox (δοκιμαστικό περιβάλλον ΑΑΔΕ / Παρόχου με δοκιμαστικό ΜΑΡΚ) και Production (επίσημη παραγωγική διαβίβαση με νομική ισχύ).',
      tips: [
        'Όταν βρίσκεστε σε Demo ή Sandbox, εμφανίζεται ευδιάκριτη μπάρα ειδοποίησης στην κορυφή της οθόνης.',
      ],
    },
    {
      id: 'cancel-invoice',
      category: 'MYDATA',
      badge: 'Ακύρωση vs Πιστωτικό',
      question: 'Πώς ακυρώνω ή διορθώνω ένα διαβιβασμένο παραστατικό;',
      answer: 'Για παραστατικά απευθείας διαβίβασης myDATA (εντός της επιτρεπόμενης προθεσμίας και πριν την αποδοχή από τον λήπτη), πατάτε «Ακύρωση» στο Αρχείο Παραστατικών ώστε να εκδοθεί Μοναδικός Αριθμός Ακύρωσης (C-MARK). Για παραστατικά που έχουν εκδοθεί μέσω Παρόχου (ΥΠΑΗΕΣ) ή σε μεταγενέστερη ημερομηνία, εκδίδετε Πιστωτικό Τιμολόγιο (5.1) ή Πιστωτικό Λιανικής (11.4) συσχετισμένο με το αρχικό ΜΑΡΚ.',
      tips: [
        'Παραστατικά που έχουν ακυρωθεί επισημαίνονται καθαρά στο αρχείο και στην εκτύπωση.',
      ],
    },
    {
      id: 'srv-lookup',
      category: 'SERVICES',
      badge: 'GSIS & EU VIES',
      question: 'Πώς λειτουργεί η αυτόματη αναζήτηση στοιχείων πελάτη μέσω ΑΦΜ;',
      answer: 'Πληκτρολογώντας 9-ψήφιο ελληνικό ΑΦΜ, η εφαρμογή ανακτά αυτόματα επωνυμία, Δ.Ο.Υ., διεύθυνση και κατάσταση δραστηριότητας μέσω ΑΑΔΕ (RgWsPublic2). Για κοινοτικούς πελάτες ΕΕ γίνεται έλεγχος εγκυρότητας μέσω EU VIES.',
    },
  ];

  public readonly filteredItems = computed(() => {
    const q = this.searchQuery().trim().toLowerCase();
    const cat = this.selectedCategory();

    return this.items.filter((item) => {
      const matchesCat = cat === 'ALL' || item.category === cat;
      if (!matchesCat) return false;
      if (!q) return true;

      return (
        item.question.toLowerCase().includes(q) ||
        item.answer.toLowerCase().includes(q) ||
        (item.badge && item.badge.toLowerCase().includes(q)) ||
        (item.tips && item.tips.some((t) => t.toLowerCase().includes(q)))
      );
    });
  });

  ngOnInit(): void {
    this.meta.updateTag({
      name: 'description',
      content:
        'Οδηγός Maranth Hub ERP: υποχρεωτική ηλεκτρονική τιμολόγηση B2B (1.1, 2.1, 1.2) έως 31/01/2027, σύνδεση με Πάροχο (ΥΠΑΗΕΣ) & AADE myDATA v2.0.2, πιστωτικά (5.1, 5.2, 11.4), ψηφιακή διακίνηση (9.3, 10.1, 10.2), έλεγχος ΑΦΜ GSIS & EU VIES.',
    });

    const faqSchema = {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: this.items.map((item) => ({
        '@type': 'Question',
        name: item.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: item.tips?.length
            ? `${item.answer} ${item.tips.join(' ')}`
            : item.answer,
        },
      })),
    };

    const script = this.doc.createElement('script');
    script.type = 'application/ld+json';
    script.id = 'maranth-faq-schema';
    script.text = JSON.stringify(faqSchema);
    this.doc.head.appendChild(script);
    this.schemaScriptEl = script;
  }

  ngOnDestroy(): void {
    if (this.schemaScriptEl) {
      this.schemaScriptEl.remove();
      this.schemaScriptEl = null;
    }
  }

  public onSearch(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.searchQuery.set(input?.value || '');
  }

  public printGuide(): void {
    if (typeof window !== 'undefined') {
      window.print();
    }
  }

  public categoryLabel(cat: HelpItem['category']): string {
    switch (cat) {
      case 'INVOICES':
        return 'Τιμολόγια & Πιστωτικά';
      case 'DISPATCH':
        return 'Ψηφιακή Διακίνηση';
      case 'MYDATA':
        return 'Πάροχος & myDATA';
      case 'SERVICES':
        return 'Υπηρεσίες & Εκτύπωση';
    }
  }
}