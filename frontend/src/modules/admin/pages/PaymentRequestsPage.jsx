import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, Check, Clock, Copy, Download, IndianRupee, Plus, ReceiptIndianRupee, UserRound, X } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { errorMessage } from '@/core/api/errors'
import { formatDate, formatDateTime, formatINR, formatPhone } from '@/core/lib/format'
import { useBranding } from '@/core/settings/usePublicSettings'
import { downloadPdf } from '@/modules/shared/download'
import { ShareButton } from '@/modules/shared/share'
import { WhatsAppButton, WhatsAppIcon, whatsappLink } from '@/modules/shared/whatsapp'
import { Badge } from '@/ui/Badge'
import { Button } from '@/ui/Button'
import { Alert, Card, Skeleton } from '@/ui/Card'
import { SegmentedControl } from '@/ui/Controls'
import { DataTable, Pagination } from '@/ui/DataTable'
import { Dialog } from '@/ui/Dialog'
import { Field, Input, Select, Textarea } from '@/ui/Field'
import { PriceInput } from '@/ui/inputs'
import { PageHeader, StatCard } from '@/ui/PageHeader'
import { SearchField } from '@/ui/SearchField'
import { useAdminAccess } from '../access'
import { paymentRequestApi } from '../api'

const ROOT = ['admin', 'payment-requests']
const STATUS = { open: 'Awaiting payment', paid: 'Paid', expired: 'Expired', cancelled: 'Cancelled' }
const TONE = { open: 'info', paid: 'success', cancelled: 'neutral', expired: 'warning' }
const VALIDITY = [1, 3, 7, 15, 30]

/** The WhatsApp message that carries the link. */
const requestMessage = (r, siteName) =>
  [
    `Hi ${r.customer?.name ?? ''},`,
    `${siteName ? `${siteName} has` : 'We have'} sent you a payment request of ${formatINR(r.amount)} for "${r.purpose}" (ref. ${r.number}).`,
    `Pay securely here: ${r.url}`,
    `This link is valid until ${formatDate(r.expiresAt)}.`,
  ].join('\n')

export default function PaymentRequestsPage() {
  const qc = useQueryClient()
  const { siteName } = useBranding()
  const canManage = useAdminAccess().can('orders', 'manage')
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [creating, setCreating] = useState(false)
  const [ready, setReady] = useState(null)
  const params = { page, limit: 20, status: status || undefined, q: q || undefined }
  const { data, isLoading } = useQuery({ queryKey: [...ROOT, params], queryFn: () => paymentRequestApi.list(params), placeholderData: keepPreviousData })
  const summary = data?.meta?.summary

  const cancel = useMutation({
    mutationFn: paymentRequestApi.cancel,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ROOT })
      toast.success('Payment link cancelled')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  return (
    <div>
      <title>Payment requests</title>
      <PageHeader
        title="Payment requests"
        description="Ask a registered customer for any amount and send them a secure link to pay online."
        actions={
          canManage && (
            <Button onClick={() => setCreating(true)}>
              <Plus /> New payment link
            </Button>
          )
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Received" value={summary ? formatINR(summary.received, { whole: true }) : '—'} hint={summary ? `${summary.paidCount} paid` : undefined} icon={IndianRupee} />
        <StatCard label="Awaiting payment" value={summary ? formatINR(summary.pending, { whole: true }) : '—'} hint={summary ? `${summary.openCount} open link${summary.openCount === 1 ? '' : 's'}` : undefined} icon={Clock} tone="accent" />
      </div>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
          <SegmentedControl
            size="sm"
            value={status}
            onChange={(s) => {
              setStatus(s)
              setPage(1)
            }}
            options={[{ value: '', label: 'All' }, ...Object.entries(STATUS).map(([value, label]) => ({ value, label }))]}
          />
          <SearchField
            value={q}
            onChange={(v) => {
              setQ(v)
              setPage(1)
            }}
            placeholder="Customer, mobile, purpose or PR number"
            className="w-full sm:w-72"
          />
        </div>
        <DataTable
          loading={isLoading}
          rows={data?.items}
          empty={{
            icon: ReceiptIndianRupee,
            title: q || status ? 'No payment requests match' : 'No payment requests yet',
            description: q || status ? undefined : 'Create a payment link for an advance, a balance or any custom amount.',
          }}
          columns={[
            {
              key: 'number',
              header: 'Request',
              cell: (r) => (
                <div>
                  <p className="code text-xs font-semibold text-slate-900">{r.number}</p>
                  <p className="text-xs text-slate-500">{formatDate(r.createdAt)}</p>
                </div>
              ),
            },
            {
              key: 'customer',
              header: 'Customer',
              cell: (r) => (
                <div>
                  <p className="text-slate-800">{r.customer?.name}</p>
                  <p className="text-xs text-slate-500">{r.customer?.phone ? formatPhone(r.customer.phone) : (r.customer?.email ?? '')}</p>
                </div>
              ),
            },
            { key: 'purpose', header: 'Purpose', cell: (r) => <span className="line-clamp-2 max-w-xs text-sm">{r.purpose}</span> },
            { key: 'amount', header: 'Amount', className: 'text-right', cell: (r) => <span className="tabular font-semibold">{formatINR(r.amount)}</span> },
            {
              key: 'status',
              header: 'Status',
              cell: (r) => (
                <div className="space-y-0.5">
                  <Badge tone={TONE[r.status]}>{STATUS[r.status]}</Badge>
                  <p className="text-xs text-slate-500">
                    {r.status === 'paid' ? `Paid ${formatDateTime(r.paidAt)}` : r.status === 'open' ? `Until ${formatDate(r.expiresAt)}` : null}
                  </p>
                </div>
              ),
            },
            {
              key: 'actions',
              header: '',
              className: 'w-px whitespace-nowrap',
              cell: (r) =>
                r.status === 'paid' ? (
                  <Button variant="ghost" size="sm" onClick={() => downloadPdf(() => paymentRequestApi.receipt(r._id), `Receipt-${r.number}.pdf`)}>
                    <Download /> Receipt
                  </Button>
                ) : r.status === 'open' ? (
                  <div className="flex items-center gap-1">
                    <WhatsAppButton phone={r.customer?.phone} text={requestMessage(r, siteName)} title="Send on WhatsApp" />
                    <CopyButton text={r.url} iconOnly />
                    {canManage && (
                      <Button variant="ghost" size="icon-sm" aria-label="Cancel link" title="Cancel link" onClick={() => window.confirm(`Cancel ${r.number}? The customer won't be able to pay it.`) && cancel.mutate(r._id)}>
                        <Ban />
                      </Button>
                    )}
                  </div>
                ) : null,
            },
          ]}
        />
        <Pagination meta={data?.meta} onPageChange={setPage} />
      </Card>

      <Dialog open={creating} onOpenChange={setCreating} title="New payment link" description="The customer pays online with UPI, card or net banking. No sign-in needed.">
        {creating && (
          <CreateRequestForm
            onCancel={() => setCreating(false)}
            onCreated={(r) => {
              setCreating(false)
              setReady(r)
              qc.invalidateQueries({ queryKey: ROOT })
            }}
          />
        )}
      </Dialog>

      <Dialog open={Boolean(ready)} onOpenChange={(o) => !o && setReady(null)} size="sm" title="Payment link ready" description={ready ? `${formatINR(ready.amount)} from ${ready.customer?.name}` : undefined}>
        {ready && <ReadyActions request={ready} siteName={siteName} />}
      </Dialog>
    </div>
  )
}

function CreateRequestForm({ onCancel, onCreated }) {
  const [customer, setCustomer] = useState(null)
  const [amount, setAmount] = useState()
  const [purpose, setPurpose] = useState('')
  const [notes, setNotes] = useState('')
  const [validDays, setValidDays] = useState(7)
  const [errors, setErrors] = useState({})

  const create = useMutation({
    mutationFn: () => paymentRequestApi.create({ userId: customer._id, amount, purpose: purpose.trim(), notes: notes.trim() || undefined, validDays }),
    onSuccess: onCreated,
    onError: (err) => toast.error(errorMessage(err)),
  })

  const submit = (e) => {
    e.preventDefault()
    const next = {}
    if (!customer) next.customer = 'Choose the customer'
    if (!amount || amount < 100) next.amount = 'Enter an amount of at least ₹1'
    else if (amount > 100_000_000) next.amount = 'The amount can be at most ₹10,00,000'
    if (!purpose.trim()) next.purpose = 'Say what the payment is for'
    setErrors(next)
    if (!Object.keys(next).length) create.mutate()
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <Field label="Customer" required error={errors.customer}>
        {() => (customer ? <ChosenCustomer customer={customer} onClear={() => setCustomer(null)} /> : <CustomerPicker onPick={(u) => (setCustomer(u), setErrors((x) => ({ ...x, customer: undefined })))} />)}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Amount" required error={errors.amount}>
          {(p) => <PriceInput {...p} value={amount} onChange={setAmount} />}
        </Field>
        <Field label="Link valid for">
          {(p) => (
            <Select {...p} value={String(validDays)} onChange={(e) => setValidDays(Number(e.target.value))}>
              {VALIDITY.map((d) => (
                <option key={d} value={d}>
                  {d} day{d === 1 ? '' : 's'}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Field label="Purpose" required error={errors.purpose} hint="Shown to the customer and printed on the receipt">
        {(p) => <Input {...p} maxLength={120} placeholder="e.g. Advance for rotavator order" value={purpose} onChange={(e) => setPurpose(e.target.value)} />}
      </Field>
      <Field label="Note for the customer" hint="Optional">
        {(p) => <Textarea {...p} rows={2} maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} />}
      </Field>
      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" loading={create.isPending}>
          Create link
        </Button>
      </div>
    </form>
  )
}

function ChosenCustomer({ customer, onClear }) {
  return (
    <div className="flex items-center gap-3 rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5">
      <UserRound className="size-5 shrink-0 text-slate-500" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-slate-900">{customer.name}</p>
        <p className="text-xs text-slate-500">{customer.phone ? formatPhone(customer.phone) : (customer.email ?? '')}</p>
      </div>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Change customer" onClick={onClear}>
        <X />
      </Button>
    </div>
  )
}

function CustomerPicker({ onPick }) {
  const [q, setQ] = useState('')
  const params = { q: q || undefined, limit: 8 }
  const { data, isLoading, isFetching } = useQuery({ queryKey: [...ROOT, 'customers', params], queryFn: () => paymentRequestApi.customers(params), placeholderData: keepPreviousData })
  const rows = data?.items ?? []
  return (
    <div className="space-y-2">
      <SearchField value={q} onChange={setQ} placeholder="Search registered customers by name, mobile or email" delay={250} />
      {isLoading ? (
        <Skeleton className="h-40" />
      ) : rows.length ? (
        <ul className="max-h-56 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200" aria-busy={isFetching}>
          {rows.map((u) => (
            <li key={u._id}>
              <button type="button" onClick={() => onPick(u)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-slate-900">{u.name}</span>
                  <span className="block text-xs text-slate-500">{u.phone ? formatPhone(u.phone) : (u.email ?? 'No mobile')}</span>
                </span>
                {!u.phone && <Badge tone="warning">No WhatsApp</Badge>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-md border border-dashed border-slate-200 py-6 text-center text-sm text-slate-500">No registered customer matches “{q}”.</p>
      )}
    </div>
  )
}

function CopyButton({ text, iconOnly = false }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      toast.error('Could not copy. Select the link and copy it.')
    }
  }
  if (iconOnly) {
    return (
      <Button variant="ghost" size="icon-sm" onClick={copy} aria-label="Copy link" title={copied ? 'Copied' : 'Copy link'}>
        {copied ? <Check /> : <Copy />}
      </Button>
    )
  }
  return (
    <Button variant={copied ? 'soft' : 'outline'} onClick={copy}>
      {copied ? <Check /> : <Copy />} {copied ? 'Copied' : 'Copy'}
    </Button>
  )
}

/** Shown once a link is made: send it on WhatsApp, copy it, or share it elsewhere. */
function ReadyActions({ request: r, siteName }) {
  const message = requestMessage(r, siteName)
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <input readOnly value={r.url} aria-label="Payment link" onFocus={(e) => e.target.select()} className="code h-10 min-w-0 flex-1 rounded-md border border-slate-300 bg-slate-50 px-3 text-xs" />
        <CopyButton text={r.url} />
      </div>
      <div className="rounded-md bg-[#d9fdd3] p-3 text-sm whitespace-pre-line text-slate-800">{message}</div>
      {!r.customer?.phone && <Alert tone="warning">This customer has no mobile number on their account. Copy the link or share it another way.</Alert>}
      <div className="flex flex-wrap gap-2">
        {r.customer?.phone && (
          <Button asChild className="bg-[#25d366] text-white hover:bg-[#1ebe5a]">
            <a href={whatsappLink(r.customer.phone, message)} target="_blank" rel="noopener noreferrer">
              <WhatsAppIcon /> Send on WhatsApp
            </a>
          </Button>
        )}
        <ShareButton item={{ title: `Payment request ${r.number}`, url: r.url, text: message }} label="Other apps" />
      </div>
    </div>
  )
}
