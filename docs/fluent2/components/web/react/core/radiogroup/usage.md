<!-- Source: https://fluent2.microsoft.design/components/web/react/core/radiogroup/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Radio group Preview

Radio groups let people select a single item from a short list. Use them in layouts that offer enough space to list up to five options or if it's important to view all options at once.

If there isn't enough space, try a [dropdown](https://fluent2.microsoft.design/components/web/react/core/dropdown/usage) instead. If you need to let people select more than one option, use [checkboxes](https://fluent2.microsoft.design/components/web/react/core/checkbox/usage). To let them immediately turn a setting on or off, try a [switch](https://fluent2.microsoft.design/components/web/react/core/switch/usage).

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/xzqd4r?file=/example.tsx)

## Resources

[

Radio group storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-radiogroup--docs)

[

Radio group storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-radiogroup--docs)

[

Radio group pattern  
WAI guidance

](https://www.w3.org/WAI/ARIA/apg/patterns/radio/)

[

Radio group migration storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/concepts-migration-from-v8-components-choicegroup-to-radiogroup-migration--docs)

* * *

## Behavior

### Default selection

Present a selected option in radio groups by default. The default selection should be placed first and should be the most logical response. Remaining options should be listed in a logical order. For more information, see the Content section.

 ![Color overview](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fradiogroup1.DQwzE7CV.webp&w=1536&h=840&f=png)

* * *

## Layout

Radio groups can be aligned vertically or horizontally. When horizontally aligned, the label can appear next to or under the input.

 ![Vertical alignment](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fradiogroup2.CjO7Ns1h.webp&w=728&h=480&f=png)

Vertical alignment (preferred)

Vertically aligned radios allow for better scannability and localization.

 ![Vertical alignment](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fradiogroup3.C8itx9Xr.webp&w=728&h=480&f=png)

Horizontal alignment

Horizontally aligned radios work well in crowded layouts to save space.

* * *

## Accessibility

Include intuitive labels with radio groups.

When tabbing, focus will fall on the first option if no options are selected. If there is a selection, focus will fall on that option first.

* * *

## Content

### Keep labels short and clear

Keep individual radio labels as concise and descriptive as possible. Use fragments instead of full sentences. If long labels can’t be avoided, text will wrap onto the next line. Never truncate radio text with an ellipsis. Use sentence case with no end punctuation.

 ![Vertical alignment](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fradiogroup4.B7mA8h6B.webp&w=728&h=440&f=png)

 ![Vertical alignment](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fradiogroup5.BE30Mbjp.webp&w=728&h=440&f=png)

Skip the period in radio labels. For the label that introduces the radio group, don’t end with a colon. For more info, go to [Periods](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=28751) in the Microsoft Writing Style Guide.

Use sentence style capitalization—only capitalize the first word. For more info, go to [Capitalization](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=33685) in the Microsoft Writing Style Guide.

### Use subtitles for more context

For complex scenarios where further explanation is needed for every option in the group, use subtext. Subtext should be a complete sentence that ends in a period. If some, but not all, options require explanation, consider using an [info label](https://fluent2.microsoft.design/components/web/react/core/infolabel/usage) with pop-up tooltip, instead of subtext, and only add these to the options that need more explanation.

### Follow logical order

List options in a logical order, such as smallest to largest, simplest to most complex, or safest to riskiest. When it makes sense, give people the option to not make a choice by including an option like “None.” If listing alphabetically, keep in mind that the order may change when localized.
