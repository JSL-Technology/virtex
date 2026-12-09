<!-- Source: https://fluent2.microsoft.design/components/web/react/core/badge/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Badge Preview

A badge is a visual indicator that communicates a status or description of an associated component. They use short text, color, and icons for quick recognition and are placed near the relavant content.

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/9uz7y0?file=/example.tsx)

## Resources

[

Badge storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-badge-badge--docs)

[

Badge storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-badge-badge--docs)

* * *

## Behavior

Badges don’t have a built-in max-width and will keep growing. If you need to add truncation, you have to add your own max-width and truncation styles.

* * *

## Layout

### Placement

Badges should be placed on or near the component they describe. They should be close enough that people can make intuitive connections between a badge and its associated component. For example, an online status badge can be placed on top of or offset on an avatar component.

 ![Placed on top](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbadge1.--IFVtV5.webp&w=728&h=440&f=png)

Placed on top

 ![Placed next to](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbadge2.D2N747jG.webp&w=728&h=440&f=png)

Placed next to

### Color

Use badge color intentionally within a layout to draw focus to the areas of highest importance. If you need to use warning and danger colors on a badge, give people a way to resolve the problem whenever possible.

 ![Semantic color](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbadge3.BzIT29PO.png&w=1536&h=440&f=png)

**Use color, especially semantic color, to show what to do next.**

### Size

Avoid mixing badge sizes in the same context.

 ![Mixing badge sizes](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbadge4.D3WGtHf0.webp&w=1536&h=440&f=png)

* * *

## Accessibility

### Focus

By default, badges don’t receive focus. If you build interaction into a badge, like including a tooltip for more context, make sure to include focus.

 ![Focus](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbadge5.C0PZicaE.webp&w=1536&h=440&f=png)

**Tooltips can help surface additional information without cluttering a layout.**

### Aria labeling

If a badge is only an icon, its information needs to be communicated with an aria label. If the badge is connected to another component, that component’s aria label should communicate the badge’s information.

* * *

## Content

Badges with text should be short and descriptive. Aim for one or two words that describe a state. Don’t try to include too much.

Use sentence style capitalization—only capitalize the first letter of the first word. For more info, see [Capitalization](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=33685) in the Microsoft Writing Style Guide.

 ![Placed on top](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbadge6.pBoQROcq.png&w=728&h=440&f=png)

**Use words that describe a state or status.**

 ![Placed next to](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fbadge7.B4z6p8V3.webp&w=728&h=440&f=png)

**Avoid labels that will truncate.**
