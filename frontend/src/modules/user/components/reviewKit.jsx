import { BadgeCheck, ChevronLeft, ChevronRight, Play, Star, X } from 'lucide-react'
import { Dialog as RDialog } from 'radix-ui'
import { useState } from 'react'
import { Link } from 'react-router'
import { cn } from '@/core/lib/cn'
import { MediaUploader } from '@/ui/MediaUploader'
import { VideoPlayer, VideoPreview } from '@/ui/VideoPreview'
import { MAX_REVIEW_PHOTOS, MAX_REVIEW_VIDEOS, monthYear, RATING_LABELS, reviewMedia } from './reviewHelpers'
import { Stars } from './Stars'

/** Five big tap targets; hover previews the label. */
export function StarPicker({ value, onChange }) {
  const [hover, setHover] = useState(0)
  const shown = hover || value
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-2 text-sm font-semibold text-slate-900">Your rating</legend>
      <div className="flex items-center gap-3" onMouseLeave={() => setHover(0)}>
        <div className="flex gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              aria-label={`${n} star${n === 1 ? '' : 's'}`}
              aria-pressed={value === n}
              onMouseEnter={() => setHover(n)}
              onClick={() => onChange(n)}
              className="grid size-11 place-items-center rounded-md hover:bg-amber-50"
            >
              <Star className={cn('size-7', n <= shown ? 'fill-amber-500 text-amber-500' : 'text-slate-300')} strokeWidth={n <= shown ? 0 : 1.6} />
            </button>
          ))}
        </div>
        <span className="text-sm font-semibold text-slate-700">{RATING_LABELS[shown]}</span>
      </div>
    </fieldset>
  )
}

/** Photo and video uploads for a review (the customer's own files, or a YouTube link). */
export function ReviewMediaField({ value, onChange, hint = 'Show the product in use: the build, the finish, the job it did.' }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-semibold text-slate-900">
        Add photos or videos{' '}
        <span className="font-normal text-slate-500">
          · Optional, up to {MAX_REVIEW_PHOTOS} photos and {MAX_REVIEW_VIDEOS} videos
        </span>
      </p>
      <MediaUploader
        audience="user"
        folder="reviews"
        value={value}
        onChange={onChange}
        maxImages={MAX_REVIEW_PHOTOS}
        maxVideos={MAX_REVIEW_VIDEOS}
        cover={false}
        hint={`${hint} Photos up to 8 MB; videos as MP4, WebM or MOV, or a YouTube link.`}
      />
    </div>
  )
}

/** Square thumbnails of a review's photos and videos; videos get a play badge. */
export function ReviewMediaStrip({ review, onOpen, size = 'size-16 sm:size-20', limit }) {
  const media = reviewMedia(review)
  if (!media.length) return null
  const shown = limit ? media.slice(0, limit) : media
  const more = media.length - shown.length
  return (
    <ul className="flex flex-wrap gap-2">
      {shown.map((m, i) => (
        <li key={m.kind + (m.item.url ?? m.item.embedUrl)}>
          <button
            type="button"
            onClick={() => onOpen(media, i)}
            className={cn('relative block overflow-hidden rounded-md border border-slate-200 bg-slate-100', size)}
            aria-label={`${m.kind === 'video' ? 'Video' : 'Photo'} ${i + 1} from ${review.author}`}
          >
            {m.kind === 'image' ? (
              <img src={m.item.url} alt={m.item.alt ?? ''} loading="lazy" className="size-full object-cover" />
            ) : (
              <>
                <VideoPreview video={m.item} className="size-full" />
                <span className="absolute inset-0 grid place-items-center bg-slate-950/25">
                  <span className="grid size-8 place-items-center rounded-full bg-white/90 text-slate-900">
                    <Play className="size-4 translate-x-px fill-current" />
                  </span>
                </span>
              </>
            )}
            {more > 0 && i === shown.length - 1 && (
              <span className="absolute inset-0 grid place-items-center bg-slate-950/55 text-sm font-semibold text-white">+{more}</span>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}

/**
 * Full-screen viewer for review photos and videos with prev/next; arrow keys work while open.
 * `viewer`: { media: [{ kind, item }], index } or null.
 */
export function MediaViewer({ viewer, onClose, onIndex }) {
  const n = viewer?.media.length ?? 0
  const current = viewer?.media[viewer.index]
  const go = (d) => onIndex((viewer.index + d + n) % n)
  return (
    <RDialog.Root open={Boolean(viewer)} onOpenChange={(o) => !o && onClose()}>
      <RDialog.Portal>
        <RDialog.Overlay className="fixed inset-0 z-50 bg-slate-950/85" />
        <RDialog.Content
          className="fixed inset-0 z-50 flex items-center justify-center p-4 focus:outline-none sm:p-12"
          onKeyDown={(e) => {
            if (n < 2) return
            if (e.key === 'ArrowLeft') go(-1)
            if (e.key === 'ArrowRight') go(1)
          }}
        >
          <RDialog.Title className="sr-only">Customer {current?.kind === 'video' ? 'video' : 'photo'}</RDialog.Title>
          <RDialog.Description className="sr-only">{n > 1 ? `${viewer.index + 1} of ${n}` : 'Review media'}</RDialog.Description>
          {current?.kind === 'image' && <img src={current.item.url} alt={current.item.alt ?? ''} className="max-h-full max-w-full rounded-md object-contain" />}
          {current?.kind === 'video' && (
            <div className="w-full max-w-4xl">
              <VideoPlayer key={current.item.url ?? current.item.embedUrl} video={current.item} title="Customer video" />
            </div>
          )}
          <RDialog.Close className="absolute top-3 right-3 grid size-11 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20" aria-label="Close">
            <X className="size-5" />
          </RDialog.Close>
          {n > 1 && (
            <>
              <button type="button" onClick={() => go(-1)} aria-label="Previous" className="absolute left-3 grid size-11 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20">
                <ChevronLeft className="size-5" />
              </button>
              <button type="button" onClick={() => go(1)} aria-label="Next" className="absolute right-3 grid size-11 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20">
                <ChevronRight className="size-5" />
              </button>
              <span className="code absolute bottom-4 text-xs tracking-widest text-white/70">
                {viewer.index + 1} / {n}
              </span>
            </>
          )}
        </RDialog.Content>
      </RDialog.Portal>
    </RDialog.Root>
  )
}

/** One review in the store-wide feed (store or product review). `clamp` shortens long text on cards. */
export function ReviewCard({ review: r, onOpenMedia, clamp = false, className }) {
  return (
    <article className={cn('flex h-full flex-col gap-3 rounded-md border border-slate-200 bg-white p-5', className)}>
      <div className="flex items-center justify-between gap-2">
        <Stars value={r.rating} size={15} />
        {r.verified && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary">
            <BadgeCheck className="size-4" strokeWidth={1.8} /> {r.kind === 'product' ? 'Verified purchase' : 'Verified buyer'}
          </span>
        )}
      </div>
      <span className="sr-only">Rated {r.rating} out of 5</span>
      {r.title && <h3 className="font-semibold leading-snug text-slate-900">{r.title}</h3>}
      {r.body && <p className={cn('text-[0.9375rem] leading-relaxed whitespace-pre-line text-slate-700', clamp && 'line-clamp-4')}>{r.body}</p>}
      <ReviewMediaStrip review={r} onOpen={onOpenMedia} size="size-16" limit={clamp ? 4 : undefined} />
      <div className="mt-auto flex items-end justify-between gap-3 pt-1">
        <div className="min-w-0 text-xs text-slate-500">
          <p className="font-semibold text-slate-700">
            {r.author}
            {r.city ? `, ${r.city}` : ''}
          </p>
          <p>{monthYear(r.createdAt)}</p>
        </div>
        {r.product && (
          <Link to={`/p/${r.product.slug}`} className="flex max-w-[55%] items-center gap-2 text-right text-xs font-medium text-slate-600 hover:text-primary">
            <span className="line-clamp-2">{r.product.name}</span>
            {r.product.image && <img src={r.product.image} alt="" loading="lazy" className="size-9 shrink-0 rounded border border-slate-200 object-contain" />}
          </Link>
        )}
      </div>
    </article>
  )
}
