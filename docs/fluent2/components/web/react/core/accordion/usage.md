<!-- Source: https://fluent2.microsoft.design/components/web/react/core/accordion/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Accordion Preview

An accordion groups sections of related content that can be opened and closed.

Accordions decrease cognitive load by letting people choose which sections of content they see, like questions in an FAQ. Never put information that's required for the current task inside an accordion. Consider a treatment that gives it more prominence.

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/frnqxt?file=/example.tsx)

## Resources

[

Accordion storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-accordion--docs)

[

Accordion storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-accordion--docs)

[

Accordion pattern  
WAI guidance

](https://www.w3.org/WAI/ARIA/apg/patterns/accordion/)

* * *

## Behavior

### Closed by default

By default, accordions items are closed. If it’s helpful to give information prominence and have it be seen automatically, specify which accordion items should be open by default.

 ![Closed by default](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Faccordion1.D4GOR8DH.webp&w=1536&h=472&f=png)

### Multiple open items

Accordion items automatically close when another is opened. Sometimes, people may prefer to have multiple items open at once. Allow this in scenarios where multiple open items won’t be overwhelming. Never put information in one accordion item that needs to be referenced in another accordion item.

 ![Multiple open items](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Faccordion2.CD-lnx8G.webp&w=1536&h=840&f=png)

* * *

## Layout

The chevron icon signifies additional content and indicates an accordion item’s interaction. The chevron can be either at the start or the end of the header. Be consistent with the icon placement within an experience.

 ![Arrow icon position correct](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Faccordion3.DUzOdXmk.webp&w=728&h=440&f=png)

 ![Arrow icon position incorrect](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Faccordion4.Bdb0BpD7.webp&w=728&h=440&f=png)

* * *

## Accessibility

Accordion headers have a button role that makes them perceivable to assistive technologies. When an accordion item is open, its `aria-expanded` and `active` properties should be set to true.

* * *

## Content

An accordion header should give an idea of the content in the accordion panel. Keep headers brief. By default, header content wraps onto the next line at smaller widths and multiple lines of text could hinder scannability.

 ![Accordion title example](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Faccordion5.BCQyFBQy.webp&w=1536&h=472&f=png)

Use sentence-style capitalization—only capitalize the first word. For more info, see [Capitalization in the Microsoft Writing Style Guide](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=33685).

Don’t use periods at the end of titles. For more info, see [Periods in the Microsoft Writing Style Guide](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=28751).
