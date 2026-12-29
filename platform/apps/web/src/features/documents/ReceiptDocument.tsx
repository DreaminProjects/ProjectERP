
export interface ReceiptLine { sku: string; name: string; quantity: string; unitCode: string; unitPriceNpr: string; lineTotalNpr: string; }
export interface BusinessIdentity {
  legalName?: string; displayName?: string; registrationNumber?: string;
  address?: string; city?: string; phone?: string; email?: string;
  ownerName?: string; logoDataUrl?: string;
}
export interface ReceiptData {
  kind: 'sale' | 'purchase' | 'payment'; businessName: string; invoiceNo: string; dateIso: string;
  identity?: BusinessIdentity; paymentMethod?: string; draft?: boolean;
  partyName: string; partyPhone?: string; partyEmail?: string;
  partyPan?: string;
  partyAddress?: string; warehouseCode?: string;
  lines: ReceiptLine[]; totalNpr: string; paidNpr: string; balanceNpr: string;
  /** VAT is shown only when a transaction actually carries it. */
  vatNpr?: string; discountNpr?: string;
}

const npr = (v: string) => `NPR ${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function amountInWords(amount: number): string {
  const ones = ['Zero','One','Two','Three','Four','Five','Six','Seven','Eight','Nine','Ten','Eleven','Twelve','Thirteen','Fourteen','Fifteen','Sixteen','Seventeen','Eighteen','Nineteen'];
  const tens = ['','','Twenty','Thirty','Forty','Fifty','Sixty','Seventy','Eighty','Ninety'];
  const two = (n: number): string => n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`;
  const three = (n: number): string => `${n >= 100 ? `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' : ''}` : ''}${n % 100 ? two(n % 100) : ''}`;
  let n = Math.round(Math.abs(amount));
  if (n === 0) return 'Zero Rupees Only';
  const parts: string[] = [];
  // Nepali/Indian grouping: crore, lakh, thousand.
  for (const [value, label] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand']] as const) {
    if (n >= value) { parts.push(`${three(Math.floor(n / value))} ${label}`); n %= value; }
  }
  if (n) parts.push(three(n));
  return `${parts.join(' ')} Rupees Only`;
}

/** Standard A4 receipt: same layout for sale and purchase, honest VAT title. */
export function ReceiptDocument({ data }: { data: ReceiptData }) {
  const vat = Number(data.vatNpr || 0);
  const discount = Number(data.discountNpr || 0);
  const subtotal = Number(data.totalNpr || 0) - vat + discount;
  const title = data.kind === 'payment' ? 'Payment Receipt' : data.kind === 'purchase' ? 'Purchase Receipt' : vat > 0 ? 'Tax Invoice' : 'Sales Invoice';
  const identity = data.identity ?? {};
  const legalName = identity.legalName || identity.displayName || data.businessName;
  const location = [identity.address, identity.city].filter(Boolean).join(', ');
  return (
    <article className="receipt-document receipt-print-area" aria-label={`${title} ${data.invoiceNo}`}>
      <header className="receipt-head">
{identity.logoDataUrl
          ? <img className="receipt-logo" src={identity.logoDataUrl} alt={`${legalName} logo`} />
          : <div className="receipt-logo-fallback" aria-hidden>{legalName.trim().charAt(0).toUpperCase() || 'B'}</div>}
        <div className="receipt-business"><strong>{legalName}</strong>
          {identity.displayName && identity.displayName !== legalName && <span>{identity.displayName}</span>}
          {location && <span>{location}</span>}
          {(identity.phone || identity.email) && <span>{[identity.phone, identity.email].filter(Boolean).join(' · ')}</span>}
          <span>{identity.registrationNumber ? `Regd/PAN: ${identity.registrationNumber}` : data.draft ? 'Regd/PAN: add in Settings' : ''}</span>
          {identity.ownerName && <span>Founder/Owner: {identity.ownerName}</span>}
        </div>
        <div className="receipt-title"><h2>{title}</h2><span>{vat > 0 ? 'VAT 13% included as shown' : 'VAT not charged on this document'}</span></div>
      </header>
      <section className="receipt-meta">
        <div><span>{data.kind === 'purchase' ? 'Supplier' : data.kind === 'payment' ? 'Received from / Paid to' : 'Customer'}</span><strong>{data.partyName}</strong>{data.partyPhone && <small>{data.partyPhone}</small>}{data.partyEmail && <small>{data.partyEmail}</small>}{data.partyPan && <small>PAN: {data.partyPan}</small>}{data.partyAddress && <small>{data.partyAddress}</small>}</div>
        <dl>
          <div><dt>{data.kind === 'purchase' ? 'Receipt No.' : 'Invoice No.'}</dt><dd>{data.invoiceNo}</dd></div>
          <div><dt>Date</dt><dd>{new Date(data.dateIso).toLocaleDateString('en-GB')}</dd></div>
          {data.warehouseCode && <div><dt>Warehouse</dt><dd>{data.warehouseCode}</dd></div>}
          {data.paymentMethod && <div><dt>Payment method</dt><dd>{data.paymentMethod}</dd></div>}
        </dl>
      </section>
      <table className="receipt-table">
        <thead><tr><th>#</th><th>SKU</th><th>Item</th><th>Qty</th><th>Unit</th><th>Rate (NPR)</th><th>Amount (NPR)</th></tr></thead>
        <tbody>{data.lines.map((line, i) => (
          <tr key={`${line.sku}-${i}`}><td>{i + 1}</td><td>{line.sku}</td><td>{line.name}</td><td>{line.quantity}</td><td>{line.unitCode}</td><td>{npr(line.unitPriceNpr)}</td><td>{npr(line.lineTotalNpr)}</td></tr>
        ))}</tbody>
      </table>
      <section className="receipt-totals">
        <p className="receipt-words"><span>Amount in words</span>{amountInWords(Number(data.totalNpr || 0))}</p>
        <dl>
          <div><dt>Subtotal</dt><dd>{npr(String(subtotal))}</dd></div>
          <div><dt>Discount</dt><dd>{discount > 0 ? `− ${npr(String(discount))}` : '—'}</dd></div>
          <div><dt>VAT (13%)</dt><dd>{vat > 0 ? npr(String(vat)) : 'Not charged'}</dd></div>
          <div className="receipt-grand"><dt>Total</dt><dd>{npr(data.totalNpr)}</dd></div>
          <div><dt>Paid</dt><dd>{npr(data.paidNpr)}</dd></div>
          <div><dt>Balance due</dt><dd>{npr(data.balanceNpr)}</dd></div>
        </dl>
      </section>
      <footer className="receipt-foot">
        <div><span>Received by</span><i /></div>
        <div><span>{identity.ownerName ? `${identity.ownerName}, Founder/Owner` : 'Authorised signature'}</span><i /></div>
        <p>Thank you for your business. This is a computer-generated document.</p>
      </footer>
    </article>
  );
}
