import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { PencilLine } from 'lucide-react'
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { toast } from 'sonner'
import { errorMessage } from '@/core/api/errors'
import { useSession } from '@/core/auth/session'
import { useBranding } from '@/core/settings/usePublicSettings'
import { Badge } from '@/ui/Badge'
import { Button } from '@/ui/Button'
import { Alert } from '@/ui/Card'
import { Dialog } from '@/ui/Dialog'
import { Field, Input, Textarea } from '@/ui/Field'
import { storeKeys, userApi } from '../api'
import { fromMediaField, toMediaField } from './reviewHelpers'
import { ReviewMediaField, StarPicker } from './reviewKit'

const STATUS = {
  pending: { tone: 'warning', label: 'Waiting for approval' },
  published: { tone: 'success', label: 'Published' },
  hidden: { tone: 'neutral', label: 'Not shown' },
}

/**
 * "Write a review" for the store as a whole. Signed-out visitors are sent to sign in first.
 * One review per customer: opening it again edits it (and it's checked again before it shows).
 */
export function StoreReviewButton({ variant = 'primary', size = 'md', className }) {
  const signedIn = useSession('user', (s) => s.status === 'authenticated')
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const { data } = useQuery({ queryKey: storeKeys.myStoreReview, queryFn: userApi.myStoreReview, enabled: signedIn })
  const existing = data?.review

  return (
    <>
      <Button
        variant={variant}
        size={size}
        className={className}
        onClick={() => (signedIn ? setOpen(true) : navigate(`/login?next=${encodeURIComponent(`${location.pathname}#write-review`)}`))}
      >
        <PencilLine /> {existing ? 'Edit your review' : 'Write a review'}
      </Button>
      {open && <StoreReviewDialog existing={existing} onOpenChange={setOpen} />}
    </>
  )
}

function StoreReviewDialog({ existing, onOpenChange }) {
  const qc = useQueryClient()
  const { siteName } = useBranding()
  const [form, setForm] = useState({
    rating: existing?.rating ?? 0,
    title: existing?.title ?? '',
    body: existing?.body ?? '',
    city: existing?.city ?? '',
    media: toMediaField(existing),
  })
  const save = useMutation({
    mutationFn: () =>
      userApi.saveStoreReview({
        rating: form.rating,
        title: form.title.trim() || undefined,
        body: form.body.trim() || undefined,
        city: form.city.trim() || undefined,
        ...fromMediaField(form.media),
      }),
    onSuccess: (data) => {
      qc.setQueryData(storeKeys.myStoreReview, data)
      onOpenChange(false)
      toast.success(data.review.status === 'hidden' ? 'Review saved' : 'Thank you! Your review will appear once our team has checked it.')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const remove = useMutation({
    mutationFn: userApi.deleteStoreReview,
    onSuccess: () => {
      qc.setQueryData(storeKeys.myStoreReview, { review: null })
      qc.invalidateQueries({ queryKey: ['public', 'review-feed'] })
      onOpenChange(false)
      toast.success('Review deleted')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const status = existing && STATUS[existing.status]

  return (
    <Dialog
      open
      onOpenChange={onOpenChange}
      title={existing ? 'Edit your review' : `Review ${siteName}`}
      description="How was buying from us: the products, delivery and support?"
      footer={
        <>
          {existing && (
            <Button variant="ghost" className="mr-auto text-red-700 hover:bg-red-50" loading={remove.isPending} onClick={() => window.confirm('Delete your review?') && remove.mutate()}>
              Delete
            </Button>
          )}
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={!form.rating} loading={save.isPending} onClick={() => save.mutate()}>
            {existing ? 'Save changes' : 'Post review'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {status && (
          <div className="flex items-center gap-2 text-sm text-slate-600">
            Status: <Badge tone={status.tone}>{status.label}</Badge>
          </div>
        )}
        <StarPicker value={form.rating} onChange={(rating) => setForm({ ...form, rating })} />
        <Field label="Headline" hint="Optional">
          {(p) => <Input {...p} maxLength={120} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Genuine parts, quick delivery" />}
        </Field>
        <Field label="Your review" hint="Optional. What did you buy, and how was the experience?">
          {(p) => <Textarea {...p} rows={5} maxLength={2000} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />}
        </Field>
        <Field label="Your town or city" hint="Optional, shown next to your name">
          {(p) => <Input {...p} maxLength={60} value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} placeholder="e.g. Meerut" />}
        </Field>
        <ReviewMediaField value={form.media} onChange={(media) => setForm((f) => ({ ...f, media }))} hint="Photos of what you received, or a short video of it at work." />
        {existing?.status === 'published' && <Alert tone="info">Saving changes sends your review for a quick check again before it shows.</Alert>}
        <p className="text-xs text-slate-500">Your review shows your first name and last initial. We check every review before it appears.</p>
      </div>
    </Dialog>
  )
}
