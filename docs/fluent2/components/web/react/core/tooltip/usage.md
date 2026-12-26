<!-- Source: https://fluent2.microsoft.design/components/web/react/core/tooltip/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Tooltip Preview

A tooltip provides supplemental, contextual information elevated near its target component.

Tooltips should be used to provide helpful but non-essential, plaintext information. Don't use them to communicate system feedback. If you need to deliver robust, formatted information, use a [popover](https://fluent2.microsoft.design/components/web/react/core/popover/usage) instead.

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/863r9e?file=/example.tsx)

## Resources

[

Tooltip storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-tooltip--docs)

[

Tooltip storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-tooltip--docs)

[

Tooltip pattern  
WAI guidance

](https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/)

* * *

## Behavior

Tooltips are triggered on hover or focus of the target component and dismissed on blur or mouse-out of the target or tooltip container.

* * *

## Layout

By default, tooltips are placed 4 pixels away from their target element on hover or focus. Adjust the tooltip’s placement using system spacing tokens to ensure the tooltip doesn’t obscure important information. The optional arrow should always point to the target element.

In busy layouts, consider using an info button to indicate there’s more information within a tooltip.

* * *

## Accessibility

For screen reader users, connect tooltips to their target element with an `id` attribute and `aria-describedby`.

* * *

## Content

Use tooltips to provide additional—not redundant—information. Limit the content in a tooltip to just the essentials. If a component is unlabeled, use a simple descriptive noun phrase in sentence case with no end punctuation.

 ![Content tooltip](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ftooltip1.H8HLCWGB.webp&w=1536&h=472&f=png)

For enabled components that could use some explanation, tooltips should describe what the component lets someone do, i.e. “Find text in this file.” Don’t use end punctuation unless there’s at least one full sentence. For disabled components, tooltips should provide the circumstances that can enable the control. Only use periods for complete sentences.

 ![Content tooltip](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ftooltip2.C1lNNAbk.webp&w=1536&h=472&f=png)
