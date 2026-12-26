<!-- Source: https://fluent2.microsoft.design/components/web/react/core/carousel/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Carousel Preview

A carousel is a dynamic component that lets users cycle through content, like featured articles, products, or services, without leaving the current page. It can be used on a page, within an app, in a drawer, or in a modal to display items such as people, cards, dates, and images. Unlike modals, carousel navigation is independent of the rest of the page, providing a self-contained experience.

* * *

Loading...

[Open in CodeSandbox](https://stackblitz.com/edit/guaar9sz?file=src%2Fexample.tsx)

## Resources

[

Carousel storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-carousel-carousel--docs)

* * *

## Behavior

Carousels have a few noteworthy behaviors: clickable actions and auto-play.

### Clickable actions

If there are clickable actions within the content area, the user may opt into interacting with it.

 ![Carousel with clickable actions](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FLight.DZ47kVER.png&w=1536&h=772&f=png)

### Auto-play

If the carousel is on auto-play, the user must always have the option of pausing the auto-play feature.

 ![Carousel with auto-play control](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FLight-1.8BpiTJo-.png&w=1536&h=772&f=png)

### Navigation

The carousel supports two distinct navigation options: Steps and Image preview.

#### Steps

Setting the Nav Type to Steps displays the chevrons and step element.

 ![Carousel with auto-play control](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FLight-2.D4lfBdf7.png&w=1536&h=652&f=png)

#### Image gallery

Setting the Nav Type to Image Gallery replaces the steps with image thumbnails.

 ![Carousel with auto-play control](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FLight-3.5hfBs3ae.png&w=1536&h=716&f=png)

* * *

## Layout

The carousel is a versatile component that can showcase a variety of elements, such as images, applications, or other content, providing designers with the flexibility to curate collections that offer users access to contextually relevant materials in unique combinations.

### Card layout

Use card-style carousels to showcase individual items like products, team members, or testimonials. Each card can contain a mix of images, text, and buttons.

 ![Carousel with card style](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FLight-4.-5GDXeb4.png&w=1536&h=746&f=png)

### Web banner layout

The web banner is ideal for highlighting promotions, announcements, or featured content. These banners typically span the full width of the screen and rotate through images or messages.

 ![Carousel with image gallery style](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FLight.DZ47kVER.png&w=1536&h=772&f=png)

### Image gallery layout

Use the image gallery layout for displaying a collection of images or videos. This type of carousel allows users to browse through visual content seamlessly.

 ![Carousel with image gallery style](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FComponent-1.C9gx3YqC.png&w=1536&h=1136&f=png)

* * *

## Accessibility

Carousels must reflow to accommodate the 400% zoom WCAG criteria. This means at when the window is 600 pixels wide and under the Carousel will snap to full screen. The content should be responsive and “shrink” to fit within the 600 to 320 window width. The image or video content keeps the aspect ration while flexing to window width.

 ![Carousel accessibility at 400% zoom and small viewports](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2FLight-5.Cl1bxCJS.png&w=1536&h=776&f=png)
