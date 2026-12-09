<!-- Source: https://fluent2.microsoft.design/components/web/react/core/field/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Field Preview

A field is a combination of a label and any form component, like an input or a select. Optionally, fields can also have info buttons, helper text, and validation states to give people clues about the information they need to enter.

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/5kf5rz?file=/example.tsx)

## Resources

[

Field storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/preview-components-field--docs)

[

Field storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-field--docs)

* * *

## Types

Fields can be used with any component that asks someone to enter information. For more information on which type of field is best for your use case, see the following pages:

[

Checkbox  
Usage guidance

](https://fluent2.microsoft.design/components/web/react/core/checkbox/usage)

[

Combobox  
Usage guidance

](https://fluent2.microsoft.design/components/web/react/core/combobox/usage)

[

Input  
Usage guidance

](https://fluent2.microsoft.design/components/web/react/core/input/usage)

[

Radio group  
Usage guidance

](https://fluent2.microsoft.design/components/web/react/core/radiogroup/usage)

[

Select  
Usage guidance

](https://fluent2.microsoft.design/components/web/react/core/select/usage)

[

Slider  
Usage guidance

](https://fluent2.microsoft.design/components/web/react/core/slider/usage)

[

Spin button  
Usage guidance

](https://fluent2.microsoft.design/components/web/react/core/spin/usage)

[

Switch  
Usage guidance

](https://fluent2.microsoft.design/components/web/react/core/switch/usage)

[

Textarea  
Usage guidance

](https://fluent2.microsoft.design/components/web/react/core/textarea/usage)

* * *

## Behavior

### Validation

Fields have styles baked in to support inline feedback after validation. Validation states will change the visual presentation of the field, for example changing to a red border in the error state.

Validation states also allow for a validation message to guide people in how to move forward. Use the `validationMessage` prop to display a message describing the state. Validation messages have default icons but you can choose to override the default icon with `validationMessageIcon`.

 ![Validation success](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ffield1.DSPNY6N5.webp&w=728&h=480&f=png)

Success

 ![Validation warning](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ffield2.Dv9QFu81.webp&w=728&h=480&f=png)

Warning

 ![Validation error](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ffield3.CK9LkojN.webp&w=1536&h=480&f=png)

Error

### Required entries

To let people know they have to fill in a field before they move on, use the `required` prop. Visually, a red asterisk will appear next to the label. Screen readers will also announce that field as required.

For forms where all fields are required, it’s unnecessary to add the required prop to every field. Instead, try a general instruction before the form begins to explain that all fields are required. If the form is for sign-in or sign-up with only two fields, like for username and password, no required indicator is necessary.

You can provide an additional signal that all fields are required by disabling the Save or Submit button until all fields are complete.

 ![Required entries](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ffield4.CIOfr60l.webp&w=1536&h=840&f=png)

### Disabled fields

If a field is disabled, only the form component will appear disabled. The label will remain in the enabled state so that it’s still perceivable to people who use assistive technologies. Any helper text or validation text that appeared before the form component became disabled will also remain enabled.

 ![Disabled fields](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ffield5.DPQQvkUm.webp&w=1536&h=480&f=png)

* * *

## Layout

By default, field labels are top-aligned above the form component. This layout is best for quickly scanning a page and entering information.

Optionally, you can left align labels if space is limited and if fields are of a consistent type and width. Use caution when left aligning the labels as it can decrease readability.

 ![Vertical alignment](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ffield6.fzEcGH_8.webp&w=1536&h=480&f=png)

Vertical alignment

 ![Horizontal alignment](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ffield7.olOhW2KH.webp&w=1536&h=480&f=png)

Horizontal alignment

* * *

## Accessibility

Avoid using placeholder text for essential information that people will need to complete the field. If you do include placeholder text, be sure it’s combined with a label. When someone focuses on the input, the placeholder disappears, and removing the prompt can make it difficult for some people, including those with cognitive impairments, to enter information.

Placeholder text must be associated with an `aria-label` for assistive technologies.

 ![Labels correct](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Finput2.Cl5csQ8N.webp&w=728&h=440&f=png)

 ![Labels incorrect](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Finput3.DwaNWi0R.webp&w=728&h=440&f=png)

* * *

## Content

### Labels

Labels briefly describe what goes in the field. Usually, a short phrase works best. In some cases, a question format is needed; but otherwise, avoid full sentences or instructional text.

Use sentence-style capitalization—only capitalize the first word. For more info, see [Capitalization](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=33685) in the Microsoft Writing Style Guide.

 ![Labels correct](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ffield8.BgQyZr9A.webp&w=728&h=440&f=png)

 ![Labels incorrect](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ffield9.CNGW0V7i.webp&w=728&h=440&f=png)

### Placeholder text

For fields that accept text entry, like inputs and textareas, don’t use placeholder text for essential information, which should appear either in the label or in helper text below the field, so it’s always visible.

Instead, use placeholder text for a short, supplementary hint, or description of the expected value. It should guide people toward how to fill in the field if it isn’t intuitive from the field label. For example, “Search for keywords, file names, or people” as placeholder text in a search box.

Skip the period in placeholder text. For more info, see [Periods](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=28751) in the Microsoft Writing Style Guide.

### Helper text

Helper text sits below a field and guides people on how to fill it in correctly. Use helper text to explain accepted values or required formats.

If you need several sentences to explain a field’s requirements, consider listing them as bullets.

Skip the period in helper text. For more info, see [Periods](https://styleguides.azurewebsites.net/Styleguide/Read?id=2700&topicid=28751) in the Microsoft Writing Style Guide.

 ![Helper text](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ffield10.Di_QRZlC.webp&w=1536&h=480&f=png)

### Validation messages

Use validation messages to guide people in how to move forward when their entry isn’t valid, or to confirm that the entry is valid. Keep these messages brief, and don’t include end punctuation unless you need multiple sentences.

 ![Validation success](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ffield1.DSPNY6N5.webp&w=728&h=480&f=png)

Success

 ![Validation warning](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ffield2.Dv9QFu81.webp&w=728&h=480&f=png)

Warning

 ![Validation warning](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ffield13.VbF2KLA9.webp&w=1536&h=440&f=png)

Error
