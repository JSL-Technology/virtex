<!-- Source: https://fluent2.microsoft.design/components/web/react/core/input/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Input Preview

An input allows people to enter short, free-form text data.

If you need to collect more than one line of information, try a [textarea](https://fluent2.microsoft.design/components/web/react/core/textarea/usage).

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/i80qj9?file=/example.tsx)

## Resources

[

Input storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-input--docs)

[

Input storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-textinput--docs)

[

Input migration storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/concepts-migration-from-v8-components-textfield-to-input-migration--docs)

* * *

## Behavior

### Masks

Inputs can be masked or have custom type attributes that will affect their formatting. Input masking can work like placeholder text to help people enter data in a specific format, like a phone number with hyphens at particular intervals.

Fluent doesn’t currently apply custom styling to masked inputs and some input types may trigger browser-based formats that don’t align with Fluent’s design language.

 ![Behavior - masks](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Finput1.CnJqLame.webp&w=1536&h=480&f=png)

* * *

## Layout

Inputs can appear standalone, as full-width block elements, or inline with text. The width of the input should fit the approximate length of the content that you expect people to enter.

* * *

## Accessibility

Avoid using placeholder text for essential information that people will need to complete the input. If you do include placeholder text, be sure it is combined with a label. When someone focuses on the input, the placeholder disappears, and removing the prompt can make it difficult for some people, including those with cognitive impairments, to enter information

Placeholder text must be associated with an `aria-label` for assistive technologies.

 ![Input Correct](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Finput2.Cl5csQ8N.webp&w=728&h=440&f=png)

 ![Input incorrect](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Finput3.DwaNWi0R.webp&w=728&h=440&f=png)

* * *

## Content

### Placeholder text

You can use placeholder text to give a short, supplementary hint, or an example of formatting for the expected input value. It should guide people toward how to provide data if it’s not intuitive from the label. For example, “Search for keywords, file names, or people” as placeholder text in a search box.

Skip the period in placeholder text. For more info, see [Periods](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=28751) in the Microsoft Writing Style Guide.

 ![Input Correct](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Finput4.nURthki8.png&w=728&h=440&f=png)

 ![Input incorrect](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Finput5.CDfPDu2R.png&w=728&h=440&f=png)

Don’t use placeholder text for essential information, which should appear either in the label or in helper text below the input, so it’s always visible. If you do include placeholder text, be sure it is combined with a label. See the [field](https://fluent2.microsoft.design/components/web/react/core/field/usage) component for more info.

 ![Combine placeholders with labels and helper text](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Finput6.BYhaoVi3.webp&w=1536&h=480&f=png)
