import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Clock, Download, Lock, ShieldCheck, XCircle } from 'lucide-react'
import { useParams } from 'react-router'
import { toast } from 'sonner'
import { errorMessage } from '@/core/api/errors'
import { formatDate, formatDateTime, formatINR } from '@/core/lib/format'
import { openRazorpayCheckout } from '@/core/payments/razorpay'
import { useBranding } from '@/core/settings/usePublicSettings'
import { downloadPdf } from '@/modules/shared/download'
import { Button } from '@/ui/Button'
import { Card, EmptyState, Skeleton } from '@/ui/Card'
import { storeApi, storeKeys } from '../api'

const CLOSED = {
  cancelled: { icon: XCircle, tone: 'text-slate-500', title: 'This payment link was cancelled', text: 'Please contact us if you still need to pay.' },
  expired: { icon: Clock, tone: 'text-amber-600', title: 'This payment link has expired', text: 'Please ask us for a new payment link.' },
}

/** A custom amount the store asked a customer to pay: review it and pay, no sign-in needed. */
export default function PaymentRequestPage() {
  const { token } = useParams()
  const qc = useQueryClient()
  const { siteName, supportPhone } = useBranding()
  const key = storeKeys.paymentRequest(token)
  const { data: req, isLoading, error } = useQuery({ queryKey: key, queryFn: () => storeApi.paymentRequest(token), retry: false })

  const pay = useMutation({
    mutationFn: async () => {
      const { payment } = await storeApi.startPaymentRequest(token)
      const result = await openRazorpayCheckout({
        payment,
        name: siteName,
        description: req.purpose,
        color: getComputedStyle(document.documentElement).getPropertyValue('--tb-primary').trim() || undefined,
      })
      if (result.status !== 'paid') {
        if (result.reason) storeApi.paymentRequestFailed(token, result.reason).catch(() => {})
        return null
      }
      return storeApi.verifyPaymentRequest(token, { providerOrderId: result.providerOrderId, paymentId: result.paymentId, signature: result.signature })
    },
    onSuccess: (updated) => {
      if (updated) qc.setQueryData(key, updated)
      else toast.info('Payment not completed. You can try again.')
    },
    onError: (err) => {
      // A charge may still be confirming: reload what the server knows instead of inviting a second payment.
      qc.invalidateQueries({ queryKey: key })
      toast.error(errorMessage(err))
    },
  })

  if (isLoading) {
    return (
      <div className="mx-auto max-w-lg space-y-4 px-4 py-10">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-72 w-full" />
      </div>
    )
  }
  if (error || !req) {
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <EmptyState icon={XCircle} title="Payment link not found" description="Check the link you were sent, or ask us for a new one." />
      </div>
    )
  }

  const closed = CLOSED[req.status]
  const paid = req.status === 'paid'
  return (
    <div className="mx-auto max-w-lg px-4 py-8 sm:py-12">
      <title>{`Payment request ${req.number} | ${siteName}`}</title>
      <meta name="robots" content="noindex" />

      {paid ? (
        <div className="mb-6 text-center">
          <CheckCircle2 className="mx-auto size-12 text-emerald-600" strokeWidth={1.6} />
          <h1 className="mt-3 font-display text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">Payment received</h1>
          <p className="mt-1 text-slate-600">Thank you{req.customerName ? `, ${req.customerName}` : ''}. Your receipt is ready below.</p>
        </div>
      ) : (
        <div className="mb-6">
          <p className="eyebrow">{siteName}</p>
          <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">Payment request</h1>
          <p className="mt-1 text-slate-600">{req.customerName ? `Hi ${req.customerName}, please` : 'Please'} review the details and pay securely below.</p>
        </div>
      )}

      {closed && (
        <div className="mb-6 flex items-start gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
          <closed.icon className={`mt-0.5 size-6 shrink-0 ${closed.tone}`} />
          <div>
            <p className="font-semibold text-slate-900">{closed.title}</p>
            <p className="text-sm text-slate-600">
              {closed.text}
              {supportPhone && ` Call or WhatsApp ${supportPhone}.`}
            </p>
          </div>
        </div>
      )}

      <Card className="overflow-hidden">
        <div className="bg-primary-soft px-5 py-6 text-center">
          <p className="text-sm font-medium text-slate-600">{paid ? 'Amount paid' : 'Amount to pay'}</p>
          <p className="price mt-1 text-4xl text-slate-900">{formatINR(req.amount)}</p>
        </div>
        <dl className="divide-y divide-slate-100 text-sm">
          <Row label="For" value={<span className="font-semibold text-slate-900">{req.purpose}</span>} />
          {req.notes && <Row label="Note" value={req.notes} />}
          <Row label="Reference" value={<span className="code">{req.number}</span>} />
          {req.phone && <Row label="Mobile" value={req.phone} />}
          {paid ? (
            <>
              <Row label="Paid on" value={formatDateTime(req.paidAt)} />
              {req.paymentId && <Row label="Payment ID" value={<span className="code text-xs">{req.paymentId}</span>} />}
            </>
          ) : (
            req.status === 'open' && <Row label="Valid until" value={formatDate(req.expiresAt)} />
          )}
        </dl>
      </Card>

      {req.status === 'open' && (
        <div className="mt-6 space-y-3">
          <Button size="lg" className="w-full" loading={pay.isPending} onClick={() => pay.mutate()}>
            <Lock /> Pay {formatINR(req.amount)}
          </Button>
          <p className="flex items-center justify-center gap-1.5 text-center text-xs text-slate-500">
            <ShieldCheck className="size-3.5" /> UPI, cards and net banking, secured by Razorpay
          </p>
        </div>
      )}
      {paid && (
        <Button variant="outline" size="lg" className="mt-6 w-full" onClick={() => downloadPdf(() => storeApi.paymentRequestReceipt(token), `Receipt-${req.number}.pdf`)}>
          <Download /> Download receipt
        </Button>
      )}
    </div>
  )
}

function Row({ label, value }) {
  return (
    <div className="flex items-start justify-between gap-4 px-5 py-3">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right text-slate-800">{value}</dd>
    </div>
  )
}
