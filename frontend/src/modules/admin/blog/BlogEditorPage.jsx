import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, ExternalLink, Eye, ImageIcon, PenLine, Plus, Quote, Search, Trash2, Type, Video, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { errorMessage } from '@/core/api/errors'
import { useDebounce } from '@/core/hooks/useDebounce'
import { formatDateTime, formatINR } from '@/core/lib/format'
import { videoPayload } from '@/core/lib/media'
import { SeoFields } from '@/modules/shared/seo'
import { ArticleBlock } from '@/modules/user/blog/ArticleBlock'
import { Badge } from '@/ui/Badge'
import { Thumb } from '@/ui/Brand'
import { Button } from '@/ui/Button'
import { Card, CardBody, CardHeader, Skeleton } from '@/ui/Card'
import { SegmentedControl, Switch } from '@/ui/Controls'
import { Field, Input, Textarea } from '@/ui/Field'
import { ImageUploader } from '@/ui/ImageUploader'
import { TagInput } from '@/ui/inputs'
import { MediaUploader } from '@/ui/MediaUploader'
import { PageHeader } from '@/ui/PageHeader'
import { useAdminAccess } from '../access'
import { BLOG_ROOT, blogApi } from '../api'

const MAX_PRODUCTS = 8
const BLOCK_TYPES = {
  text: { label: 'Text', icon: Type },
  image: { label: 'Photo', icon: ImageIcon },
  video: { label: 'Video', icon: Video },
  quote: { label: 'Quote', icon: Quote },
}

let seq = 0
const newKey = () => `b${++seq}`

/** `<input type="datetime-local">` speaks local time without a zone. */
const toLocalInput = (d) => {
  if (!d) return ''
  const date = new Date(d)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

const emptyBlock = (type) => ({ key: newKey(), type, text: '', cite: '', caption: '', image: [], video: [] })

/** API post → editor state. Photos and videos sit in the arrays the uploaders work with. */
function toForm(post) {
  return {
    title: post?.title ?? '',
    slug: post?.slug ?? '',
    excerpt: post?.excerpt ?? '',
    cover: post?.cover ? [post.cover] : [],
    blocks: post?.blocks?.length
      ? post.blocks.map((b) => ({
          ...emptyBlock(b.type),
          text: b.text ?? '',
          cite: b.cite ?? '',
          caption: b.caption ?? '',
          image: b.image ? [b.image] : [],
          video: b.video ? [{ kind: 'video', item: b.video }] : [],
        }))
      : [emptyBlock('text')],
    category: post?.category ?? '',
    tags: post?.tags ?? [],
    authorName: post?.authorName ?? '',
    products: (post?.products ?? []).filter((p) => p.name),
    status: post?.status ?? 'draft',
    featured: Boolean(post?.featured),
    publishedAt: toLocalInput(post?.publishedAt),
    seo: post?.seo ?? { title: '', description: '' },
  }
}

const hasContent = (b) => (b.type === 'text' || b.type === 'quote' ? Boolean(b.text.trim()) : b.type === 'image' ? Boolean(b.image[0]) : Boolean(b.video[0]))

/** Editor state → API body. Empty blocks are left out (the server drops them too). */
function toPayload(f, { isNew }) {
  const opt = (v) => v.trim() || undefined
  const image = (i) => ({ media: i.media, ...(i.alt ? { alt: i.alt } : {}) })
  const blocks = f.blocks.filter(hasContent).map((b) => {
    if (b.type === 'text') return { type: 'text', text: b.text }
    if (b.type === 'quote') return { type: 'quote', text: b.text.trim(), cite: opt(b.cite) }
    if (b.type === 'image') return { type: 'image', image: image(b.image[0]), caption: opt(b.caption) }
    return { type: 'video', video: videoPayload(b.video[0].item), caption: opt(b.caption) }
  })
  return {
    title: f.title.trim(),
    ...(isNew && !f.slug.trim() ? {} : { slug: f.slug.trim() }),
    excerpt: f.excerpt.trim(),
    cover: f.cover[0] ? image(f.cover[0]) : null,
    blocks,
    category: f.category.trim(),
    tags: f.tags,
    authorName: f.authorName.trim(),
    products: f.products.map((p) => p._id),
    status: f.status,
    featured: f.featured,
    publishedAt: f.publishedAt ? new Date(f.publishedAt).toISOString() : null,
    seo: { title: f.seo.title?.trim() ?? '', description: f.seo.description?.trim() ?? '' },
  }
}

/** /admin/blog/new and /admin/blog/:id. */
export default function BlogEditorPage() {
  const { id } = useParams()
  const isNew = !id || id === 'new'
  const { data: post, isLoading, error } = useQuery({ queryKey: [...BLOG_ROOT, 'post', id], queryFn: () => blogApi.get(id), enabled: !isNew })
  if (!isNew && isLoading) return <Skeleton className="h-[32rem]" />
  if (!isNew && error) {
    return (
      <PageHeader title="Article not found" description={errorMessage(error)} back={{ to: '/admin/blog', label: 'Blog' }} />
    )
  }
  return <Editor key={id ?? 'new'} post={isNew ? null : post} />
}

function Editor({ post }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const canEdit = useAdminAccess().can('content', 'manage')
  const isNew = !post
  const [saved, setSaved] = useState(post)
  const [form, setForm] = useState(() => toForm(post))
  const [view, setView] = useState('write')
  const set = (patch) => setForm((f) => ({ ...f, ...patch }))

  const baseline = useMemo(() => JSON.stringify(toPayload(toForm(saved), { isNew })), [saved, isNew])
  const dirty = JSON.stringify(toPayload(form, { isNew })) !== baseline

  // A tab closed mid-article asks first.
  useEffect(() => {
    if (!dirty) return undefined
    const warn = (e) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const { data: vocab } = useQuery({ queryKey: [...BLOG_ROOT, 'vocabulary'], queryFn: blogApi.vocabulary, staleTime: 60_000 })

  const save = useMutation({
    mutationFn: (status) => {
      const body = toPayload({ ...form, status }, { isNew })
      return isNew ? blogApi.create(body) : blogApi.update(saved._id, body)
    },
    onSuccess: (result, status) => {
      qc.invalidateQueries({ queryKey: BLOG_ROOT })
      qc.setQueryData([...BLOG_ROOT, 'post', result._id], result)
      toast.success(status === 'published' ? (saved?.status === 'published' ? 'Article updated' : 'Article published') : 'Draft saved')
      if (isNew) {
        navigate(`/admin/blog/${result._id}`, { replace: true })
        return
      }
      setSaved(result)
      setForm(toForm(result))
    },
    onError: (err) => toast.error(errorMessage(err)),
  })

  const publish = (status) => {
    if (!form.title.trim()) return toast.error('Give the article a title first')
    if (status === 'published' && !toPayload(form, { isNew }).blocks.length) return toast.error('Write something in the article before publishing it')
    save.mutate(status)
  }

  const live = saved?.status === 'published'
  const url = `${window.location.origin}/blog/${form.slug || saved?.slug || '…'}`
  const firstText = form.blocks.find((b) => b.type === 'text' && b.text.trim())?.text ?? ''
  const autoExcerpt = firstText
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(#+|-)\s+/gm, '')
    .replace(/\*\*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160)

  return (
    <>
      <PageHeader
        back={{ to: '/admin/blog', label: 'Blog' }}
        title={isNew ? 'New article' : saved.title}
        meta={!isNew && (live ? <Badge tone="success" dot>Published</Badge> : <Badge dot>Draft</Badge>)}
        description={!isNew ? `Last saved ${formatDateTime(saved.updatedAt)} · ${saved.readingMinutes} min read · ${saved.views} views` : 'Write it here; it goes live at /blog when you publish.'}
        actions={
          <>
            {live && (
              <Button asChild variant="outline">
                <a href={`/blog/${saved.slug}`} target="_blank" rel="noopener noreferrer">
                  <ExternalLink /> View
                </a>
              </Button>
            )}
            {canEdit &&
              (live ? (
                <>
                  <Button variant="ghost" disabled={save.isPending} onClick={() => publish('draft')}>
                    Unpublish
                  </Button>
                  <Button loading={save.isPending} disabled={!dirty} onClick={() => publish('published')}>
                    Update
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="outline" disabled={save.isPending || (!isNew && !dirty)} onClick={() => publish('draft')}>
                    Save draft
                  </Button>
                  <Button loading={save.isPending} onClick={() => publish('published')}>
                    Publish
                  </Button>
                </>
              ))}
          </>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          <Card>
            <CardBody className="space-y-5">
              <Field label="Title" required>
                {(p) => (
                  <Input
                    {...p}
                    value={form.title}
                    maxLength={160}
                    onChange={(e) => set({ title: e.target.value })}
                    placeholder="e.g. How to choose a power tiller for a small farm"
                    className="h-12 text-lg font-semibold"
                  />
                )}
              </Field>
              <Field label="Summary" hint="One or two sentences shown on article cards and in search results. Left empty, the first lines are used.">
                {(p) => <Textarea {...p} rows={2} maxLength={300} value={form.excerpt} onChange={(e) => set({ excerpt: e.target.value })} placeholder={autoExcerpt} />}
              </Field>
              <div>
                <p className="mb-1.5 text-sm font-semibold text-slate-900">Cover photo</p>
                <ImageUploader
                  audience="admin"
                  folder="blog"
                  max={1}
                  cover={false}
                  aspect="aspect-[16/9]"
                  gridClassName="grid-cols-1 sm:max-w-md"
                  label="Upload a cover photo"
                  value={form.cover}
                  onChange={(cover) => set({ cover })}
                />
                <p className="mt-1.5 text-xs text-slate-500">A wide photo (16:9) works best. It is also the picture shown when the article is shared on WhatsApp.</p>
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Article"
              description="Build it from blocks: text, photos, videos and quotes, in the order readers see them."
              action={
                <SegmentedControl
                  size="sm"
                  value={view}
                  onChange={setView}
                  options={[
                    { value: 'write', label: 'Write' },
                    { value: 'preview', label: 'Preview' },
                  ]}
                />
              }
            />
            <CardBody>
              {view === 'write' ? (
                <BlockEditor blocks={form.blocks} onChange={(blocks) => set({ blocks })} />
              ) : (
                <ArticlePreview form={form} />
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Search engine listing" description="What Google shows for this article. Left empty, the title and summary are used." />
            <CardBody>
              <SeoFields value={form.seo} onChange={(seo) => set({ seo })} placeholder={{ title: form.title, description: form.excerpt || autoExcerpt }} url={url} />
            </CardBody>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader title="Publishing" />
            <CardBody className="space-y-4">
              <Switch
                label="Featured"
                description="Shown first on the blog and on the home page."
                checked={form.featured}
                onCheckedChange={(featured) => set({ featured })}
              />
              <Field label="Publish date" hint="Leave empty to use the moment you publish. A future date keeps it hidden until then.">
                {(p) => <Input {...p} type="datetime-local" value={form.publishedAt} onChange={(e) => set({ publishedAt: e.target.value })} />}
              </Field>
              <Field label="Web address" hint={isNew ? 'Made from the title if left empty.' : 'Changing it breaks links already shared.'}>
                {(p) => (
                  <div className="flex items-center rounded-md border border-slate-300 bg-slate-50 pl-3 text-sm text-slate-500 focus-within:ring-2 focus-within:ring-primary/30">
                    /blog/
                    <input
                      {...p}
                      value={form.slug}
                      maxLength={100}
                      onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-') })}
                      placeholder="made-from-the-title"
                      className="h-10 min-w-0 flex-1 rounded-r-md bg-white px-2 text-slate-900 outline-none"
                    />
                  </div>
                )}
              </Field>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Organise" />
            <CardBody className="space-y-4">
              <Field label="Topic" hint="One topic per article, e.g. Buying guides. Readers can filter by it.">
                {(p) => (
                  <>
                    <Input {...p} list="blog-categories" maxLength={60} value={form.category} onChange={(e) => set({ category: e.target.value })} placeholder="Buying guides" />
                    <datalist id="blog-categories">
                      {(vocab?.categories ?? []).map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </>
                )}
              </Field>
              <div>
                <p className="mb-1.5 text-sm font-semibold text-slate-900">Tags</p>
                <TagInput value={form.tags} onChange={(tags) => set({ tags })} max={10} placeholder="Add a tag and press Enter" />
                <TagSuggestions all={vocab?.tags ?? []} chosen={form.tags} onPick={(t) => set({ tags: [...form.tags, t] })} />
              </div>
              <Field label="Author" hint="Shown under the title. Left empty, the store name is used.">
                {(p) => <Input {...p} maxLength={80} value={form.authorName} onChange={(e) => set({ authorName: e.target.value })} />}
              </Field>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Products in this article" description={`Shown under the article with prices, up to ${MAX_PRODUCTS}.`} />
            <CardBody className="space-y-3">
              {form.products.length > 0 && (
                <ul className="divide-y divide-slate-100 rounded-md border border-slate-200">
                  {form.products.map((p) => (
                    <li key={p._id} className="flex items-center gap-2.5 px-2.5 py-2">
                      <Thumb src={p.image?.url ?? p.image} className="size-9 shrink-0 rounded border border-slate-200" />
                      <span className="line-clamp-2 min-w-0 flex-1 text-sm font-medium text-slate-900">{p.name}</span>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${p.name}`}
                        onClick={() => set({ products: form.products.filter((x) => x._id !== p._id) })}
                      >
                        <X />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {form.products.length < MAX_PRODUCTS && (
                <ProductSearch exclude={form.products.map((p) => p._id)} onPick={(p) => set({ products: [...form.products, p] })} />
              )}
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  )
}

/* ───────────────────────── Blocks ───────────────────────── */

function BlockEditor({ blocks, onChange }) {
  const update = (key, patch) => onChange(blocks.map((b) => (b.key === key ? { ...b, ...patch } : b)))
  const move = (i, to) => {
    const next = blocks.slice()
    const [b] = next.splice(i, 1)
    next.splice(to, 0, b)
    onChange(next)
  }
  const insert = (at, type) => {
    const next = blocks.slice()
    next.splice(at, 0, emptyBlock(type))
    onChange(next)
  }

  return (
    <div className="space-y-3">
      {blocks.map((b, i) => {
        const meta = BLOCK_TYPES[b.type]
        return (
          <section key={b.key} className="group rounded-lg border border-slate-200 bg-white focus-within:border-slate-300">
            <header className="flex items-center gap-2 border-b border-slate-100 px-3 py-1.5">
              <meta.icon className="size-4 text-slate-400" />
              <span className="text-xs font-semibold text-slate-600">{meta.label}</span>
              <span className="ml-auto flex items-center gap-0.5">
                <Button variant="ghost" size="icon-sm" aria-label="Move up" disabled={i === 0} onClick={() => move(i, i - 1)}>
                  <ArrowUp />
                </Button>
                <Button variant="ghost" size="icon-sm" aria-label="Move down" disabled={i === blocks.length - 1} onClick={() => move(i, i + 1)}>
                  <ArrowDown />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove ${meta.label.toLowerCase()} block`}
                  className="text-slate-500 hover:bg-red-50 hover:text-red-700"
                  onClick={() => onChange(blocks.filter((x) => x.key !== b.key))}
                >
                  <Trash2 />
                </Button>
              </span>
            </header>
            <div className="p-3">
              <BlockFields block={b} onChange={(patch) => update(b.key, patch)} />
            </div>
          </section>
        )
      })}
      {!blocks.length && <p className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-500">The article is empty. Add a block to start.</p>}
      <AddBlockBar onAdd={(type) => insert(blocks.length, type)} />
    </div>
  )
}

function BlockFields({ block: b, onChange }) {
  const caption = (
    <Input value={b.caption} maxLength={300} onChange={(e) => onChange({ caption: e.target.value })} placeholder="Caption (optional)" aria-label="Caption" className="mt-2" />
  )
  switch (b.type) {
    case 'text':
      return (
        <>
          <AutoTextarea value={b.text} onChange={(text) => onChange({ text })} placeholder="Write here…" aria-label="Text" />
          <p className="mt-1.5 text-xs text-slate-500">
            <code>## Heading</code> · <code>- list item</code> · <code>**bold**</code> · <code>[link text](/p/product-address)</code> · blank line = new paragraph
          </p>
        </>
      )
    case 'quote':
      return (
        <>
          <AutoTextarea value={b.text} onChange={(text) => onChange({ text })} placeholder="A line worth highlighting" aria-label="Quote" minRows={2} />
          <Input value={b.cite} maxLength={120} onChange={(e) => onChange({ cite: e.target.value })} placeholder="Who said it (optional)" aria-label="Quote source" className="mt-2" />
        </>
      )
    case 'image':
      return (
        <>
          <ImageUploader
            audience="admin"
            folder="blog"
            max={1}
            cover={false}
            aspect="aspect-[16/9]"
            gridClassName="grid-cols-1 sm:max-w-md"
            label="Upload a photo"
            value={b.image}
            onChange={(image) => onChange({ image })}
          />
          {caption}
        </>
      )
    case 'video':
      return (
        <>
          <MediaUploader
            audience="admin"
            folder="blog"
            maxImages={0}
            maxVideos={1}
            cover={false}
            value={b.video}
            onChange={(video) => onChange({ video })}
            hint="Upload an MP4, WebM or MOV file, or paste a YouTube or Vimeo link."
          />
          {caption}
        </>
      )
    default:
      return null
  }
}

function AddBlockBar({ onAdd }) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-2.5">
      <span className="mr-1 flex items-center gap-1.5 text-sm font-medium text-slate-600">
        <Plus className="size-4" /> Add
      </span>
      {Object.entries(BLOCK_TYPES).map(([type, meta]) => (
        <Button key={type} variant="outline" size="sm" onClick={() => onAdd(type)}>
          <meta.icon /> {meta.label}
        </Button>
      ))}
    </div>
  )
}

/** Grows with its content so long sections don't scroll inside a tiny box. */
function AutoTextarea({ value, onChange, minRows = 4, ...props }) {
  const ref = useRef(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight + 2}px`
  }, [value])
  return <Textarea ref={ref} rows={minRows} value={value} onChange={(e) => onChange(e.target.value)} className="resize-none text-[0.9375rem]" {...props} />
}

function ArticlePreview({ form }) {
  const blocks = form.blocks.filter(hasContent).map((b) => ({ ...b, image: b.image[0], video: b.video[0]?.item }))
  return (
    <article className="mx-auto max-w-2xl">
      {form.category && <p className="text-sm font-semibold text-primary">{form.category}</p>}
      <h1 className="mt-1 font-display text-3xl leading-tight font-semibold text-slate-900">{form.title || 'Untitled article'}</h1>
      {form.excerpt && <p className="mt-3 text-lg text-slate-600">{form.excerpt}</p>}
      {form.cover[0] && <img src={form.cover[0].url} alt="" className="mt-6 aspect-[16/9] w-full rounded-md object-cover" />}
      <div className="mt-8 space-y-7">
        {blocks.length ? (
          blocks.map((b, i) => <ArticleBlock key={i} block={b} title={form.title} />)
        ) : (
          <p className="flex items-center gap-2 text-sm text-slate-500">
            <PenLine className="size-4" /> Nothing written yet.
          </p>
        )}
      </div>
      <p className="mt-8 flex items-center gap-1.5 border-t border-slate-100 pt-4 text-xs text-slate-500">
        <Eye className="size-3.5" /> Preview. The live page also shows the date, reading time, share buttons and the products below.
      </p>
    </article>
  )
}

/* ───────────────────────── Sidebar helpers ───────────────────────── */

function TagSuggestions({ all, chosen, onPick }) {
  const lower = new Set(chosen.map((t) => t.toLowerCase()))
  const left = all.filter((t) => !lower.has(t.toLowerCase())).slice(0, 12)
  if (!left.length || chosen.length >= 10) return null
  return (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {left.map((t) => (
        <button
          key={t}
          type="button"
          onClick={() => onPick(t)}
          className="rounded-full border border-slate-200 px-2 py-0.5 text-xs text-slate-600 hover:border-primary hover:text-primary"
        >
          + {t}
        </button>
      ))}
    </div>
  )
}

function ProductSearch({ exclude, onPick }) {
  const [q, setQ] = useState('')
  const term = useDebounce(q.trim(), 300)
  const { data, isFetching } = useQuery({
    queryKey: [...BLOG_ROOT, 'product-search', term],
    queryFn: () => blogApi.products({ q: term, limit: 8 }),
    enabled: term.length >= 2,
    placeholderData: keepPreviousData,
  })
  const results = term.length >= 2 ? (data?.items ?? []).filter((p) => !exclude.includes(p._id)) : []
  return (
    <div className="relative">
      <Input prefix={<Search className="size-4" />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products" aria-label="Search products to add" />
      {results.length > 0 && (
        <ul className="absolute inset-x-0 top-full z-10 mt-1 max-h-72 overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg">
          {results.map((p) => (
            <li key={p._id}>
              <button
                type="button"
                className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-50"
                onClick={() => {
                  onPick({ _id: p._id, name: p.name, slug: p.slug, image: p.image?.url ?? null })
                  setQ('')
                }}
              >
                <Thumb src={p.image?.url} className="size-9 shrink-0 rounded border border-slate-200" />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-1 text-sm font-medium text-slate-900">{p.name}</span>
                  <span className="tabular text-xs text-slate-500">{formatINR(p.price)}</span>
                </span>
                <Plus className="size-4 text-primary" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {term.length >= 2 && !isFetching && data && !results.length && <p className="mt-1 text-xs text-slate-500">No live products match “{term}”.</p>}
    </div>
  )
}
