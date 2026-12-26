<!-- Source: https://fluent2.microsoft.design/components/web/react/core/skeleton/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Skeleton Preview

A skeleton lets people know that a section of content is loading without blocking other parts of the page.

Skeletons are great for hinting at the structure of information in a layout. Use them to gradually load content that takes longer than a second. If you don’t know the structure, try a progress bar or spinner. Skeletons let people know something is happening, but not how long until it’s done. Avoid them for long processes.

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/7fckeb?file=/example.tsx)

## Resources

[

Skeleton storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/preview-components-skeleton--docs)

* * *

## Behavior

Skeletons have two animation styles, wave and pulse. Wave is the default animation and provides the smoothest transition. In most cases, especially those with a lot of skeletons on screen at once, stick with wave for a fluid experience.

Whenever possible, make simultaneous calls for data to avoid staggered loading. If a staggered load is unavoidable, make sure the skeleton animations stay in sync. Otherwise, the experience may start to feel busy and fragmented.

* * *

## Layout

### Communicate what’s essential

Use skeletons to prep people for new data. Don’t use them for fixed parts of a layout, like tabs in an app bar.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F327b4ac7cce4ec053a87afc0442d72cf61946b20.B5_ev3U5.webp&w=1536&h=840&f=png)

When loading dynamic components with variable final content, use the skeleton to communicate consistent, high-level information. Most importantly, keep it simple. For example, if loading a persona, the skeleton should reflect an avatar, a title, and a subtitle. There’s no need to reflect specifics, like a presence badge, even if they’re present in the loaded content

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F54f4e94e4840f196c6b5efd2431ad868ee1f0015.D7IVmkTS.webp&w=1536&h=440&f=png)

* * *

## Accessibility

### Focusable components

If a loading component is focusable and showing skeleton content, make sure to include an accessible name or label to communicate that it’s loading. After content is loaded, ensure that keyboard focus doesn’t get disrupted.

### Live regions and aria-busy

For larger or more important blocks of skeleton content, consider implementing a live region ( `aria-live`) to inform screen readers when the content is finished loading. Live regions can become disruptive if used incorrectly, so be sure that aren’t too many live regions and set the appropriate politeness level to avoid constantly interrupting the screen reader announcements.

If you have multiple skeletons in a live region but aren’t sure they will update simultaneously, try `aria-busy`. You can set `aria-busy` to true to make screen readers wait until all content is loaded before making an announcement. Once the content is loaded, set aria-busy to false to let screen readers know content is ready.
