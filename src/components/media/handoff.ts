// A picture passed from one screen to another (a gallery picture to the video or photo screen).
let start: Blob | undefined
/** The next time the Video screen opens, it starts from this picture. */
export const startVideoFrom = (picture: Blob | undefined) => (start = picture)
export function takeVideoStart() {
  const picture = start
  start = undefined
  return picture
}
