import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Save } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { errorMessage } from '@/core/api/errors'
import { fillTemplate } from '@/core/seo/templates'
import { publicSettingsKey } from '@/core/settings/usePublicSettings'
import { Button } from '@/ui/Button'
import { Card, CardBody, CardHeader, Skeleton } from '@/ui/Card'
import { Tabs } from '@/ui/Controls'
import { Field, Input, Textarea } from '@/ui/Field'
import { ImageUploader } from '@/ui/ImageUploader'
import { PageHeader } from '@/ui/PageHeader'
import { GooglePreview, LengthHint, SEO_LIMITS, SeoFields, SharePreview } from '@/modules/shared/seo'
import { useAdminAccess } from '../access'
import { adminApi, adminKeys } from '../api'

const SAMPLES = {
  product: { name: 'NB-WP-15 1.5-Inch 3HP Petrol Water Pump', brand: 'Neptune', price: '₹8,499', category: 'Water pumps' },
  category: { name: 'Water pumps' },
  store: { name: 'Arihant Trading Company', city: ' (Budhana, Uttar Pradesh)' },
  blog: {},
}
const PLACEHOLDERS = {
  product: '{name} {brand} {price} {category} {site}',
  category: '{name} {site}',
  store: '{name} {city} {site}',
  blog: '{site}',
}
const TEMPLATE_COPY = {
  product: { title: 'Default for every product page', description: 'Used when a product has no SEO title or description of its own.' },
  category: { title: 'Default for every category page', description: 'Used when a category has no SEO title or description of its own.' },
  store: { title: 'Default for every seller store page', description: 'Used when a seller store has no SEO title or description of its own.' },
  blog: { title: 'The blog’s main page (/blog)', description: 'Each article uses its own SEO fields, or else its title and summary.' },
}

/** Search engine and social share titles for the whole storefront. Pages with their own SEO fields keep them. */
export default function SeoSettingsPage() {
  const { data, isLoading } = useQuery({ queryKey: adminKeys.settings, queryFn: adminApi.settings })
  if (isLoading || !data) return <Skeleton className="h-96" />
  return <SeoForm key={data.seo ? JSON.stringify(data.seo) : 'none'} settings={data} />
}

function SeoForm({ settings }) {
  const qc = useQueryClient()
  const canEdit = useAdminAccess().can('settings', 'manage')
  const site = settings.branding.siteName
  const [seo, setSeo] = useState(settings.seo)
  // Profile links are edited one per line and sent as a list.
  const [sameAs, setSameAs] = useState((settings.seo.organization?.sameAs ?? []).join('\n'))
  const [tab, setTab] = useState('home')
  const set = (group, patch) => setSeo((s) => ({ ...s, [group]: { ...s[group], ...patch } }))
  const save = useMutation({
    mutationFn: () =>
      adminApi.updateSettings('seo', {
        ...seo,
        home: { ...seo.home, ogImage: seo.home.ogImage ? { media: seo.home.ogImage.media, alt: seo.home.ogImage.alt } : null },
        organization: {
          ...seo.organization,
          sameAs: sameAs
            .split(/\s+/)
            .map((u) => u.trim())
            .filter(Boolean),
        },
      }),
    onSuccess: (data) => {
      qc.setQueryData(adminKeys.settings, data)
      qc.invalidateQueries({ queryKey: publicSettingsKey })
      toast.success('SEO settings saved')
    },
    onError: (err) => toast.error(errorMessage(err)),
  })
  const origin = window.location.origin
  const home = seo.home

  return (
    <>
      <PageHeader
        title="SEO settings"
        description="How the storefront appears on Google and when links are shared on WhatsApp or Facebook. Allow some time for changes to show on Google."
        actions={
          canEdit && (
            <Button loading={save.isPending} onClick={() => save.mutate()}>
              <Save /> Save
            </Button>
          )
        }
      />
      <Tabs
        value={tab}
        onValueChange={setTab}
        tabs={[
          { value: 'home', label: 'Home page' },
          { value: 'product', label: 'Product pages' },
          { value: 'category', label: 'Category pages' },
          { value: 'store', label: 'Seller stores' },
          { value: 'blog', label: 'Blog' },
          { value: 'search', label: 'Search engines' },
        ]}
      />
      <div className="mt-6">
        {tab === 'home' ? (
          <div className="flex flex-col gap-6">
            <Card>
              <CardHeader title="General" description="Title tag and meta description for the home page. {site} is your store name." />
              <CardBody className="flex flex-col gap-5">
                <SeoFields value={home} onChange={(v) => set('home', v)} url={origin} placeholder={{ title: site }} />
                <Field label="Meta keywords" hint="Comma separated. Most search engines ignore these, but some marketplaces read them.">
                  {(p) => <Input {...p} value={home.keywords} maxLength={500} onChange={(e) => set('home', { keywords: e.target.value })} />}
                </Field>
              </CardBody>
            </Card>
            <Card>
              <CardHeader title="Social share" description="Open Graph (og) tags: what Facebook and WhatsApp show when your home page is shared." />
              <CardBody className="grid gap-5 lg:grid-cols-2">
                <div className="flex flex-col gap-4">
                  <Field label="og:title" hint={<LengthHint text={home.ogTitle} limits={SEO_LIMITS.ogTitle} />}>
                    {(p) => <Input {...p} value={home.ogTitle} maxLength={SEO_LIMITS.ogTitle.hard} placeholder={fillTemplate(home.title, { site })} onChange={(e) => set('home', { ogTitle: e.target.value })} />}
                  </Field>
                  <Field label="og:description" hint={<LengthHint text={home.ogDescription} limits={SEO_LIMITS.ogDescription} />}>
                    {(p) => (
                      <Textarea
                        {...p}
                        rows={4}
                        value={home.ogDescription}
                        maxLength={SEO_LIMITS.ogDescription.hard}
                        placeholder={fillTemplate(home.description, { site })}
                        onChange={(e) => set('home', { ogDescription: e.target.value })}
                      />
                    )}
                  </Field>
                  <Field label="Share image" hint="1200×630 works best. Empty = your storefront logo.">
                    {() => (
                      <ImageUploader
                        audience="admin"
                        folder="branding"
                        max={1}
                        aspect="aspect-[1.91/1]"
                        gridClassName="grid-cols-1"
                        value={home.ogImage ? [home.ogImage] : []}
                        onChange={(imgs) => set('home', { ogImage: imgs[0] ?? null })}
                        compact
                        label="Upload image"
                      />
                    )}
                  </Field>
                </div>
                <div className="self-start rounded-lg bg-slate-50 p-4">
                  <p className="mb-2 text-xs font-semibold text-slate-500">WhatsApp preview</p>
                  <SharePreview
                    url={origin}
                    title={home.ogTitle || fillTemplate(home.title, { site })}
                    description={home.ogDescription || fillTemplate(home.description, { site })}
                    image={home.ogImage?.url}
                  />
                </div>
              </CardBody>
            </Card>
          </div>
        ) : tab === 'search' ? (
          <SearchEnginesCard seo={seo} set={set} sameAs={sameAs} setSameAs={setSameAs} site={site} />
        ) : (
          <TemplateCard kind={tab} value={seo[tab]} onChange={(v) => set(tab, v)} site={site} />
        )}
      </div>
    </>
  )
}

function TemplateCard({ kind, value, onChange, site }) {
  const vars = { site, ...SAMPLES[kind] }
  const copy = TEMPLATE_COPY[kind]
  return (
    <Card>
      <CardHeader title={copy.title} description={`${copy.description} Fill-ins: ${PLACEHOLDERS[kind]}`} />
      <CardBody className="grid gap-5 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <Field label="Title tag template">{(p) => <Input {...p} value={value.title} maxLength={160} onChange={(e) => onChange({ ...value, title: e.target.value })} />}</Field>
          <Field label="Meta description template">
            {(p) => <Textarea {...p} rows={4} value={value.description} maxLength={320} onChange={(e) => onChange({ ...value, description: e.target.value })} />}
          </Field>
        </div>
        <div className="self-start rounded-lg bg-slate-50 p-4">
          <p className="mb-2 text-xs font-semibold text-slate-500">Example: Google preview</p>
          <GooglePreview url={window.location.origin} title={fillTemplate(value.title, vars)} description={fillTemplate(value.description, vars)} />
          <div className="mt-3 space-y-1">
            <LengthHint text={fillTemplate(value.title, vars)} limits={SEO_LIMITS.title} />
            <LengthHint text={fillTemplate(value.description, vars)} limits={SEO_LIMITS.description} />
          </div>
        </div>
      </CardBody>
    </Card>
  )
}

/** Ownership codes for Google Search Console and Bing, and who the business is (other spellings, social profiles). */
function SearchEnginesCard({ seo, set, sameAs, setSameAs, site }) {
  const verification = seo.verification ?? { google: '', bing: '' }
  const org = seo.organization ?? { alternateNames: '', sameAs: [] }
  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader
          title="Site ownership"
          description="Google Search Console and Bing Webmaster Tools ask you to prove the site is yours. Choose the “HTML tag” method there and paste the tag (or just its code) here, save, then press Verify there."
        />
        <CardBody className="grid gap-4 lg:grid-cols-2">
          <Field label="Google Search Console" hint={'e.g. <meta name="google-site-verification" content="…">'}>
            {(p) => <Input {...p} value={verification.google} maxLength={300} onChange={(e) => set('verification', { google: e.target.value })} placeholder="Paste the tag or the code" />}
          </Field>
          <Field label="Bing Webmaster Tools" hint={'e.g. <meta name="msvalidate.01" content="…">'}>
            {(p) => <Input {...p} value={verification.bing} maxLength={300} onChange={(e) => set('verification', { bing: e.target.value })} placeholder="Paste the tag or the code" />}
          </Field>
          <p className="text-xs text-slate-500 lg:col-span-2">
            After verifying, submit <code>{window.location.origin}/sitemap.xml</code> under Sitemaps in both tools so every product, category and article gets found.
          </p>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Your business" description="Helps search engines connect searches for your name, in any spelling, to this site." />
        <CardBody className="grid gap-4 lg:grid-cols-2">
          <Field
            label="Other names people search for"
            hint={`Comma separated. Common spellings of “${site}” (with and without spaces, singular and plural) are already included.`}
          >
            {(p) => (
              <Input
                {...p}
                value={org.alternateNames}
                maxLength={300}
                onChange={(e) => set('organization', { alternateNames: e.target.value })}
                placeholder="e.g. Tools Hub India, ToolsHub Store"
              />
            )}
          </Field>
          <Field label="Social and listing profiles" hint="One link per line: Facebook, Instagram, YouTube, LinkedIn, your Google Business profile. Up to 10.">
            {(p) => <Textarea {...p} rows={4} value={sameAs} onChange={(e) => setSameAs(e.target.value)} placeholder="https://www.instagram.com/yourstore" />}
          </Field>
        </CardBody>
      </Card>
    </div>
  )
}
