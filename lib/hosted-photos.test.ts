import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listHostedPhotos, loungePhotos, omitPrivatePlaceData, photoAlt, publicPlaceData } from './hosted-photos.ts'

const SOURCE_NAME = 'places/ChIJ-example/photos/secret-photo-name'

function rawPlace() {
  return {
    id: 'ChIJ-example',
    rating: 4.6,
    photos: [{ name: SOURCE_NAME, widthPx: 4000, heightPx: 3000 }],
    hosted_photos: [
      {
        url: 'https://cdn.airportlounges.ca/lounges/ac-cafe-yyz-2.jpg',
        thumb_url: 'https://cdn.airportlounges.ca/lounges/ac-cafe-yyz-2-thumb.jpg',
        width: 1600,
        height: 900,
        thumb_width: 640,
        thumb_height: 360,
        index: 2,
        source: {
          name: SOURCE_NAME,
          authorAttributions: [{ displayName: 'A Traveller', photoUri: 'https://lh3.googleusercontent.com/a/avatar' }],
        },
      },
      {
        url: 'https://cdn.airportlounges.ca/lounges/ac-cafe-yyz-1.jpg',
        thumb_url: 'https://cdn.airportlounges.ca/lounges/ac-cafe-yyz-1-thumb.jpg',
        width: 1600,
        height: 1200,
        index: 1,
        source: { name: 'places/ChIJ-example/photos/other-secret', authorAttributions: [{ displayName: 'A Traveller' }] },
      },
      {
        url: 'https://places.googleapis.com/v1/places/x/photos/y/media?key=secret',
        thumb_url: 'https://lh3.googleusercontent.com/lounge-photo',
        index: 3,
        source: { name: SOURCE_NAME },
      },
    ],
  }
}

test('hosted photos are CDN urls in index order and omit the private source', () => {
  const photos = listHostedPhotos(rawPlace())
  assert.deepEqual(photos.map(photo => photo.index), [1, 2])
  assert.equal(photos[0].url, 'https://cdn.airportlounges.ca/lounges/ac-cafe-yyz-1.jpg')
  assert.equal(photos[0].thumbUrl, 'https://cdn.airportlounges.ca/lounges/ac-cafe-yyz-1-thumb.jpg')
  assert.equal(photos[1].thumbUrl, 'https://cdn.airportlounges.ca/lounges/ac-cafe-yyz-2-thumb.jpg')
  assert.equal(photos[0].attribution, 'A Traveller')
  const serialized = JSON.stringify(photos)
  assert.equal(serialized.includes('source'), false)
  assert.equal(serialized.includes('places.googleapis.com'), false)
  assert.equal(serialized.includes('lh3.googleusercontent.com'), false)
  assert.equal(serialized.includes(SOURCE_NAME), false)
  assert.equal(serialized.includes('secret'), false)
})

test('real hosted photos rank above AI local images, and Google photos are ignored', () => {
  const photos = loungePhotos({
    googlePlaceData: rawPlace(),
    images: [
      { storage_path: 'lounges/ai-hero.png', is_primary: true, sort_order: 1, is_ai_generated: true, alt_text: 'AI interior' },
      { storage_path: 'lounges/real-local.jpg', is_primary: false, sort_order: 2, is_ai_generated: false, alt_text: 'Maple Leaf Lounge seating' },
    ],
    loungeName: 'Air Canada Cafe',
    airport: 'Toronto Pearson (YYZ)',
  })
  assert.deepEqual(photos.map(photo => photo.provenance), ['hosted', 'hosted', 'local', 'ai'])
  assert.equal(photos[0].thumbUrl.endsWith('ac-cafe-yyz-1-thumb.jpg'), true)
  assert.equal(photos[0].url.endsWith('ac-cafe-yyz-1.jpg'), true)
  assert.equal(photos[0].alt, 'Air Canada Cafe at Toronto Pearson (YYZ)')
  assert.equal(photos[1].alt, 'Air Canada Cafe at Toronto Pearson (YYZ), photo 2')
  assert.equal(photos[2].url, 'https://cdn.airportlounges.ca/lounges/real-local.jpg')
  assert.equal(photos[2].alt, 'Air Canada Cafe at Toronto Pearson (YYZ) — Maple Leaf Lounge seating')
  const serialized = JSON.stringify(photos)
  assert.equal(serialized.includes('places.googleapis.com'), false)
  assert.equal(serialized.includes(SOURCE_NAME), false)
})

test('no hosted photos and no local images yields an empty list for the placeholder', () => {
  const photos = loungePhotos({
    googlePlaceData: { photos: [{ name: SOURCE_NAME }] },
    images: [],
    loungeName: 'Quiet Room',
    airport: 'YOW',
  })
  assert.deepEqual(photos, [])
})

test('local images remain when a lounge has no hosted photos', () => {
  const photos = loungePhotos({
    googlePlaceData: null,
    images: [{ storage_path: 'plaza/01.jpg', is_primary: true }],
    loungeName: 'Plaza Premium',
    airport: 'Vancouver (YVR)',
  })
  assert.equal(photos.length, 1)
  assert.equal(photos[0].provenance, 'local')
  assert.equal(photos[0].alt, photoAlt('Plaza Premium', 'Vancouver (YVR)'))
})

test('publicPlaceData keeps CDN photos and drops Google photo names', () => {
  const place = publicPlaceData(rawPlace())
  const serialized = JSON.stringify(place)
  assert.equal(serialized.includes(SOURCE_NAME), false)
  assert.equal(serialized.includes('places.googleapis.com'), false)
  assert.equal(serialized.includes('lh3.googleusercontent.com'), false)
  assert.equal(serialized.includes('"source"'), false)
  assert.equal(serialized.includes('ac-cafe-yyz-1-thumb.jpg'), true)
  assert.equal(place.rating, 4.6)
  const again = listHostedPhotos(place)
  assert.equal(again[0].attribution, 'A Traveller')
  assert.equal(again[0].thumbUrl.endsWith('-1-thumb.jpg'), true)
})

test('omitPrivatePlaceData removes the blob that carries photo names', () => {
  const lounge = {
    name: 'Air Canada Cafe',
    google_place_data: rawPlace(),
  }
  const safe = omitPrivatePlaceData(lounge)
  assert.equal('google_place_data' in safe, false)
  assert.equal(safe.name, 'Air Canada Cafe')
  assert.equal(JSON.stringify(safe).includes(SOURCE_NAME), false)
  assert.equal(lounge.google_place_data.photos[0].name, SOURCE_NAME)
})
