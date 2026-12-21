import { RichText } from '@/ui/RichText'
import { VideoPlayer } from '@/ui/VideoPreview'

/** One piece of the article (see backend blog.model.js). Also the admin editor's preview. */
export function ArticleBlock({ block: b, title }) {
  switch (b.type) {
    case 'text':
      return <RichText text={b.text} className="space-y-5 text-[1.0625rem] leading-[1.75] text-slate-700 [&_h2]:pt-4 [&_h2]:text-2xl [&_h3]:pt-2 [&_h3]:text-lg" />
    case 'quote':
      return (
        <blockquote className="border-l-4 border-accent py-1 pl-5">
          <p className="font-display text-xl leading-snug font-semibold text-slate-900 sm:text-2xl">“{b.text}”</p>
          {b.cite && <cite className="mt-2 block text-sm text-slate-500 not-italic">— {b.cite}</cite>}
        </blockquote>
      )
    case 'image':
      return (
        <figure>
          <img src={b.image.url} alt={b.image.alt || b.caption || ''} loading="lazy" className="w-full rounded-md bg-slate-100" />
          {b.caption && <figcaption className="mt-2 text-center text-sm text-slate-500">{b.caption}</figcaption>}
        </figure>
      )
    case 'video':
      return (
        <figure>
          <VideoPlayer video={b.video} title={b.caption || b.video.title || title} />
          {b.caption && <figcaption className="mt-2 text-center text-sm text-slate-500">{b.caption}</figcaption>}
        </figure>
      )
    default:
      return null
  }
}
