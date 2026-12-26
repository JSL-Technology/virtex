<!-- Source: https://fluent2.microsoft.design/components/web/react/core/image/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Image Preview

Images, like photos and illustrations, help reinforce a message and express your product or app's style.

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/fp0u3s?file=/example.tsx)

## Resources

[

Image storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-image--docs)

[

Image storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-image--docs)

* * *

## Layout

To give an image additional prominence, you can use the `shadow` prop to make it appear elevated. Too many shadows can cause a busy layout, so use them sparingly.

 ![Image layout](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fimage1.bzCNKPfQ.webp&w=1536&h=440&f=png)

* * *

## Accessibility

Use the `alt` prop to provide a text attribution for images. Alt text should be brief but accurate—one or two sentences that describe the image and its context. If the image represents a function, be sure to indicate that. If it’s meant to be consumed with other objects on the page, consider that as well.

Don’t repeat information that’s on the page in alt text since screen readers will read it twice.

If images are solely decorative and don’t provide useful information or context, use `role="presentation"` to hide them from assistive technologies.
