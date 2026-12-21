import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Download, ReceiptIndianRupee } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { formatDate, formatINR } from '@/core/lib/format'
import { downloadPdf } from '@/modules/shared/download'
import { Badge } from '@/ui/Badge'
import { Button } from '@/ui/Button'
import { Card, EmptyState, Skeleton } from '@/ui/Card'
import { Pagination } from '@/ui/DataTable'
import { storeKeys, userApi } from '../../api'

const STATUS = { open: 'To pay', paid: 'Paid', expired: 'Expired' }
const TONE = { open: 'info', paid: 'success', expired: 'warning' }

/** Custom payments the store asked for: pay the open ones, download receipts for the paid ones. */
export default function PaymentsPage() {
  const [page, setPage] = useState(1)
  const { data, isLoading } = useQuery({ queryKey: storeKeys.myPayments({ page }), queryFn: () => userApi.paymentRequests({ page, limit: 10 }), placeholderData: keepPreviousData })

  return (
    <div>
      <title>Payments</title>
      <h1 className="mb-1 text-2xl font-semibold text-slate-900">Payments</h1>
      <p className="mb-5 text-sm text-slate-500">Payment requests sent to you, and receipts for the ones you&apos;ve paid.</p>
      {isLoading ? (
        <Skeleton className="h-48" />
      ) : !data?.items.length ? (
        <EmptyState icon={ReceiptIndianRupee} title="No payment requests" description="When we send you a payment link, it shows up here too." />
      ) : (
        <Card className="divide-y divide-slate-100">
          {data.items.map((r) => (
            <div key={r._id} className="flex flex-wrap items-center gap-x-4 gap-y-2 p-4">
              <div className="min-w-0 flex-1">
                <p className="font-medium text-slate-900">{r.purpose}</p>
                <p className="text-xs text-slate-500">
                  <span className="code">{r.number}</span> · {r.status === 'paid' ? `Paid ${formatDate(r.paidAt)}` : `Requested ${formatDate(r.createdAt)}`}
                </p>
              </div>
              <span className="tabular font-semibold text-slate-900">{formatINR(r.amount)}</span>
              <Badge tone={TONE[r.status]}>{STATUS[r.status] ?? r.status}</Badge>
              {r.status === 'paid' ? (
                <Button variant="outline" size="sm" onClick={() => downloadPdf(() => userApi.paymentRequestReceipt(r._id), `Receipt-${r.number}.pdf`)}>
                  <Download /> Receipt
                </Button>
              ) : r.status === 'open' ? (
                <Button asChild size="sm">
                  <Link to={new URL(r.url).pathname}>Pay now</Link>
                </Button>
              ) : null}
            </div>
          ))}
        </Card>
      )}
      <Pagination meta={data?.meta} onPageChange={setPage} />
    </div>
  )
}
