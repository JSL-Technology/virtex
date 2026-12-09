<!-- Source: https://fluent2.microsoft.design/components/web/react/core/slider/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Slider Preview

A slider lets someone set a value from a given range. Sliders can take immediate effect, like a volume control, or can require a submission, like in a form.

Use a slider for imprecise values. Don't use them for ranges that are very small or very large. For precise numerical inputs, like a dollar amount, try an [input](https://fluent2.microsoft.design/components/web/react/core/input/usage).

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/vgbsy4?file=/example.tsx)

## Resources

[

Slider storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-slider--docs)

[

Slider storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-slider--docs)

[

Slider pattern  
WAI guidance

](https://www.w3.org/WAI/ARIA/apg/patterns/slider/)

[

Slider migration storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/concepts-migration-from-v8-components-slider-migration--v-8-example)

* * *

## Types

 ![Slider default](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fslider1.G4BkjXSF.webp&w=728&h=480&f=png)

Default

Default sliders let someone choose any approximate value along an unmarked range, like brightness controls.

 ![Slider step](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fslider2.CksZTDYz.webp&w=728&h=480&f=png)

Step

Step sliders divide a track into discrete values, like screen resolutions settings, and will snap the thumb to the specific value closest to the where the track was selected.

* * *

## Behavior

Sliders can be manipulated by moving the thumb along the track, or by selecting a spot along the track that the thumb will jump to. All interactions are optimized for mouse, keyboard, and touch.

 ![Thumb selection](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fslider3.BG6iuxES.webp&w=728&h=480&f=png)

Thumb selection

 ![Track selection](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fslider4.DvFMdcWc.webp&w=728&h=480&f=png)

Track selection

* * *

## Layout

Sliders can be laid out vertically or horizontally.

 ![Vertical alignment](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fslider5.B5my6_iN.webp&w=728&h=480&f=png)

Vertical alignment

 ![Horizontal alignment](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fslider6.It_QGCU9.webp&w=728&h=480&f=png)

Horizontal alignment

* * *

## Accessibility

Use sliders with a label, even if that label is hidden. It’s common to use a tooltip to label the current value of a slider. This information in the tooltip must be perceivable to people using screen readers.

 ![Slider label](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fslider7.3jlXBNs0.webp&w=1536&h=472&f=png)

* * *

## Content

Slider labels should briefly describe what the range represents. Define the values at the min and max of the range. For non-numerical ranges, use parallel terminology, like min/max and high/low.

 ![Content correct](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fslider8.Btj2F246.webp&w=728&h=440&f=png)

 ![Content incorrect](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fslider9.k0RjG1f0.webp&w=728&h=440&f=png)
