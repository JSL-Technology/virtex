<!-- Source: https://fluent2.microsoft.design/accessibility/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Accessibility

At Microsoft, our mission to help everybody achieve more means that we acknowledge and account for the experiences of different backgrounds, perspectives, and abilities. In design, we do that by recognizing and remedying exclusion, solving for one and extending to many, and learning from diversity.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fa11y-1.BE6b-SF3.webp&w=1536&h=940&f=png)

* * *

## Building for diverse experiences

A well-built product will provide the same quality experience to everyone, regardless of a particular person’s ability. Fluent’s components meet or surpass WCAG 2.1 AA standards to ensure an accessible foundation. Follow these guidelines to make sure that you use our building blocks to create accessible, delightful experiences.

Use the checkpoints listed here as foundational guidelines to building accessible experiences.

* * *

## Structure, hierarchy, and navigation

A clear structure and hierarchy makes navigating an experience intuitive and fluid. Organize information in a logical and predictable way that helps people see relationships, make connections, and find their way around. Use tools like the [type ramp and text formatting](https://fluent2.microsoft.design/typography), [color](https://fluent2.microsoft.design/color), dividers, and spacing to create groupings and levels of importance within an interface.

#### Top tip: create scannable headings

Section headings with large or bold text can help visual users quickly scan and understand information for efficient navigation. To enhance navigation efficiency for everyone, use heading elements in a logical order.

 ![Consistent heading hierarchies](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fa11y-2.BCpvhZJI.webp&w=728&h=441&f=png)

Use consistent heading hierarchies

 ![Mixed heading levels](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fa11y-3.Wdow1_mR.webp&w=728&h=441&f=png)

Don’t mix up heading levels or overuse large headings

* * *

## Keyboard navigation and assistive technologies

Keep in mind the diverse ways people interact with and move through an experience. Many people will choose to use a keyboard to navigate a page. And assistive technologies, like screen readers or text-to-braille, allow every user to interact with our products seamlessly.

Always account for these interactions when designing an interface.

#### Top tip: manage focus

Manage focus to help those who rely on the keyboard by letting them visually determine what will they interact with. Focus should follow ”z“ pattern from left to right and top to bottom and not be “lost” after someone closes a temporary UI, like a dialog.

 ![Correctly managed focus](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fa11y-4.BvVvdaUa.webp&w=728&h=441&f=png)

 ![Incorrectly managed focus](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fa11y-5.CedrAdJm.webp&w=728&h=441&f=png)

* * *

## Color

Colors in Microsoft experiences must pass [WCAG AA contrast ratios](https://fluent2.microsoft.design/color). Standard text must have a contrast ratio of at least 4.5:1 with the background. Large text (above 18.5 pixels Bold, or 24 pixels Regular) must have a contrast ratio of at least 3:1. Interactive components and non-textual components (like icons) must have a contrast ratio of at least 3:1 against adjacent colors.

 ![Correct contrast](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fa11y-6.r5hHX14G.webp&w=728&h=441&f=png)

 ![Correct contrast](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fa11y-7.CHwqpJcB.webp&w=728&h=441&f=png)

* * *

## Responsive layouts

Users have different priorities and requirements that affect how they view the content. They can specify their preferences for portrait or landscape orentation as well as zoom levels. An application should respond and reflow content without losing information.

#### Top tip: design for zoom

Design page layouts so that content reflows and can be presented without horizontal scrolling for zooms up to 400%. This means designing down to a 320 pixel breakpoint. Design for text zoom up to 200% without content clipping.

**Platform distinction**

The scale on Android devices may vary by manufacturer versions.

 ![Correct zoom](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fa11y-8.GMbyrdtA.webp&w=728&h=441&f=png)

 ![Incorrect zoom](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fa11y-9.BcdlJq6X.webp&w=728&h=441&f=png)

* * *

## Rich media and alternatives

People learn and understand information in different ways. Using images, graphics, and videos can make content easier to comprehend for many people, in particular for those with cognitive and learning disabilities. They can also serve as cues that are used by people with visual impairments to orient themselves in the content.

However, you should always provide alternatives to rich media so that people who can’t perceive the visual or audio information don’t miss out on the same content.

#### Top tip

Provide descriptive alt text for visual media that is accessible to screen readers. When rendering closed captions on video media, make them customizable so that anyone can set their own contrast preferences. If customizability isn’t feasible, be sure to provide sufficient color contrast.

 ![Correct alternate text](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fa11y-10.CqxI-MVj.webp&w=728&h=441&f=png)

 ![Correct alternate text](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fa11y-11.MXQbx7MT.webp&w=728&h=441&f=png)

* * *

## Meaningful text

To create an experience built for focus, use helpful and plain language when designing your interface. Be as concise, consistent, and descriptive as possible. Every sentence should communicate something new and meaninful. Follow the [content design guidance](https://fluent2.microsoft.design/content-design) and the read the content section of each component’s usage guidance for more info.

#### Top tip: Keep it simple

Steer clear of overly complicated or specific language. This makes skimming information easy and also helps people who may not have English as a first language.

* * *

## Code standards

Inclusive design means we think about accessibility from the first wireframe to the last div. Follow web standards for writing logical and semantic code. Refer to the WAI-ARIA authoring practices for a detailed guide to developing accessible experiences.

[

WAI-ARIA authoring  
Web Accessibility Initiative

](https://www.w3.org/WAI/ARIA/apg/)

* * *

## Design accessibility specs

When creating design specifications, documenting considersations for people using assistive technologies are just as important as padding and colors. Carefully consider and communicate the intended interactions across devices and detail elements like focus order, screen reader annotations, and semantic structure.

 ![Design accessibilty specs](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fa11y-12.D1qlO4S6.webp&w=1536&h=841&f=png)

[

A11y - Focus Order  
Install our Figma plugin

](https://www.figma.com/community/plugin/731310036968334777/A11y---Focus-Order)

[

Accessible Design Toolkit  
Download the kit

](https://www.figma.com/community/file/1327037919540849715/accessible-design-toolkit)

## Resources

For more information about including accessibility into your design and development process, check out these resources.

[

Microsoft Inclusive Design  
Start using in code

](https://inclusive.microsoft.design/)

[

Techniques for WCAG 2.1  
Web Accessibility Initiative

](https://www.w3.org/WAI/WCAG21/Techniques/)
