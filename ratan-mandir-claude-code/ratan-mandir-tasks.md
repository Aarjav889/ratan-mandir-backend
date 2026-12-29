# Ratan Mandir: two tasks for Claude Code

Do only these two tasks. Make no other design or content changes to the site.

# Task 1: Blog ("Journal") with admin screens

## How to work
- Read `ratan-mandir-frontend` and `ratan-mandir-backend` first and tell me your plan in short.
- Work on a new branch `journal`. Do not push, deploy or change the live database without asking.
- Use the site's current colours, fonts, header and footer. The footer already has a "Journal" link: point it to the new page.
- No images anywhere in the blog.

## Categories (separate from product categories)
Beginner's Guides, Rituals & Mantras, Festivals & Muhurat, Care & Cleaning, Certificates & Trust, Stories & Meaning.
Admin can add, rename and hide categories.

## Journal list page (`/journal`)
- Heading "Ratan Mandir Journal", line under it: "Simple reading on practice, traditions and care."
- Category chips with "All": centred and wrapping on desktop; one swipeable line on mobile, at least 44px tall.
- "Latest": the newest post in the selected category, as one full-width card above the others, with a "LATEST" badge.
- Other posts, newest first: 3 columns on desktop, 1 on mobile. Do not repeat the latest one.
- Each card: category top left, publish date top right (format "28 Dec 2026"), title, short summary, "Read article".
- Add pagination or "Load more" after 12 posts, and a friendly message for an empty category.

## Article page (`/journal/[slug]`)
- "Back to Journal" link; category top left and date top right; title; summary; divider.
- Body about 780px wide with headings, paragraphs, lists and a highlighted note.
- "Read next": two other posts from the same category, or the latest posts if there are not enough.
- Page title, meta description and Article structured data for search engines.

## Admin panel
- Fit it into the existing admin panel's layout and style, with a "Blog" item in the sidebar.
- "All posts" screen: "+ New post" button; count cards for All, Published, Scheduled and Draft that also filter the list; search by title; table with title, category, date, status and Edit.
- Categories panel on the same screen: add, rename, hide.
- "Write or edit" screen: title, short summary, article editor (heading, bold, italic, list, link, note box), category, publish date (a future date means scheduled), page address (slug), search description; Preview, Save draft, Publish; Delete with a confirmation.
- Only admins can write. Sanitize the body HTML.
- Visitors see only published posts whose date is today or earlier.

## Content
Do not publish made-up articles. Create the pages with test drafts only; I will write the real posts.


## Visual reference
Open the matching files in the `design/` folder before building, and follow their layout, spacing and colours. They are design mock-ups, not production code: rewrite them as components in our stack. `{{ ... }}` marks dynamic data, `/_blob/...` image links will not load, and all text, prices and dates in them are samples. Where a mock-up and this file differ, this file wins.
Files for this task: journal-*, article-*, admin-*.

# Task 2: Logo placeholder for missing product images
Whenever a product image is not uploaded yet, or fails to load, show a placeholder instead of a broken image or alt text.
- Placeholder: the site's existing Ratan Mandir logo, centred on a light cream background (#f3e9d3), with "Photo coming soon" under it. Same size and shape as the real photo, so the layout does not move.
- Handle both cases: empty image value, and a URL that errors (404 and so on).
- Make it one reusable component and use it everywhere a product image appears: home, listings, search, product page gallery and thumbnails, "You May Also Like", wishlist, cart, checkout, order history and the admin product screens.
- On very small thumbnails show only the logo.
- Keep the logo file in the frontend itself, so it does not depend on Cloudinary.
- Once a real photo is uploaded it must show automatically.
- Do not add placeholders to the blog: it has no images.
- Visual reference: `design/image-placeholder.html`. Copy only the "Photo coming soon" tile from it, nothing else on that screen.

# Finish
Run lint and build, check at 375px and 1366px, and tell me what changed and what is left.
