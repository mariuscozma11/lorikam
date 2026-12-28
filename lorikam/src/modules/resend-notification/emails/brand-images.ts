import contents from "./brand-assets.json"

const sizes: Record<keyof typeof contents, [number, number]> = {
  logo: [220, 66],
  phone_whatsapp_icon: [44, 21],
  mail_icon: [21, 21],
  website_icon: [21, 21],
  facebook_icon: [21, 21],
  instagram_icon: [21, 21],
  tikotok_icon: [21, 21],
}

const contentId = (name: string) => "lorikam-" + name.replace("_", "-")
const attachments = (Object.keys(sizes) as (keyof typeof contents)[]).map(name => ({
  contentId: contentId(name), content: contents[name], contentType: "image/png", filename: name + ".png",
}))

export const brandAttachments = attachments

export function brandImage(name: keyof typeof contents, alt = "") {
  const [width, height] = sizes[name]
  return `<img src="cid:${contentId(name)}" alt="${alt}" width="${width}" height="${height}" style="border:0;vertical-align:middle;max-width:100%;height:auto;">`
}

export function previewBrandImages(html: string) {
  for (const { contentId, content } of attachments) {
    html = html.replaceAll(`src="cid:${contentId}"`, `src="data:image/png;base64,${content}"`)
  }
  return html
}
