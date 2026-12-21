import { useState } from 'react'
import { mergeMedia, splitMedia, videoPayload } from '@/core/lib/media'

export const MAX_REVIEW_PHOTOS = 5
export const MAX_REVIEW_VIDEOS = 2
export const RATING_LABELS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent']
export const monthYear = (d) => new Date(d).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })

/** A review's photos then videos, as the viewer steps through them. */
export const reviewMedia = (r) => [...(r.images ?? []).map((item) => ({ kind: 'image', item })), ...(r.videos ?? []).map((item) => ({ kind: 'video', item }))]

/** Photos and videos for the review form (MediaUploader's shape), and back to what the API takes. */
export const toMediaField = (r) => mergeMedia(r?.images ?? [], r?.videos ?? [])
export function fromMediaField(list) {
  const { images, videos } = splitMedia(list)
  return { images: images.map((i) => ({ media: i.media })), videos: videos.map(videoPayload) }
}

/** State for one MediaViewer: `open(media, index)` and the props to spread on it. */
export function useMediaViewer() {
  const [viewer, setViewer] = useState(null)
  return {
    open: (media, index) => setViewer({ media, index }),
    props: { viewer, onClose: () => setViewer(null), onIndex: (index) => setViewer((v) => ({ ...v, index })) },
  }
}
