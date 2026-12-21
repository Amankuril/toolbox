import { C, brandForPdf, createPdf, date, money } from '#modules/invoices/pdf.kit.js';

const METHOD = { card: 'Card', upi: 'UPI', netbanking: 'Net banking', wallet: 'Wallet', emi: 'EMI', paylater: 'Pay later' };

/**
 * Receipt for a paid custom payment request (A4). Not a tax invoice.
 * @param request the payment request (lean, `user` populated)
 * @returns {Promise<Buffer>}
 */
export async function renderPaymentReceiptPdf(request) {
  const brand = await brandForPdf();
  const k = createPdf({
    brand,
    runningTitle: `Receipt ${request.number}`,
    info: { Title: `Payment receipt ${request.number}`, Author: brand.siteName, Subject: request.purpose },
  });
  const { left, width } = k;
  const user = request.user ?? {};
  const paidAt = request.payment?.paidAt ?? request.updatedAt;

  k.header({
    title: 'PAYMENT RECEIPT',
    subtitle: 'Not a tax invoice',
    eyebrow: null,
    chip: [
      ['Receipt no.', request.number],
      ['Paid on', date(paidAt)],
    ],
  });

  k.parties([
    { title: 'Received from', name: user.name ?? 'Customer', lines: [user.phone, user.email] },
    { title: 'Paid to', name: brand.siteName, lines: [brand.contact] },
  ]);

  k.facts([
    ['Payment method', `Online${request.payment?.method ? ` · ${METHOD[request.payment.method] ?? request.payment.method}` : ''}`],
    ['Payment reference', request.payment?.id ?? '—'],
    ['Requested on', date(request.createdAt)],
  ]);

  // Purpose + amount, as a one-line statement.
  k.label('Towards', left, k.y);
  k.y = k.text(request.purpose, left, k.y + 10, { font: 'bold', size: 11, color: C.INK, width }) + 4;
  if (request.notes) k.y = k.text(request.notes, left, k.y, { size: 8.5, color: C.MUTED, width }) + 4;
  k.y += 10;

  const boxW = 230;
  k.y = k.totals(left + width - boxW, k.y, boxW, [], ['Received', money(request.amount)]);
  k.y += 18;
  k.text(
    `Received with thanks the sum of ${money(request.amount)} from ${user.name ?? 'the customer'} towards "${request.purpose}".`,
    left,
    k.y,
    { size: 8.5, width },
  );
  return k.finish(`${brand.siteName} · Payment receipt ${request.number} · This is a computer-generated receipt and needs no signature.`);
}
