<!-- Source: https://fluent2.microsoft.design/components/web/react/core/tagpicker/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Tag picker

A Tag picker combines a text input and a dropdown giving people a way to select an option from a list or enter their own choice. These selections are represented as [tags](https://fluent2.microsoft.design/components/web/react/core/tag/usage).

* * *

## Behavior

### Selecting from a dropdown

When a user clicks into a tag picker, they invoke a dropdown that shows a list of items the user can choose. These are provided by the system and can represent files, people, and meetings. Clicking on one of the list items will close the dropdown and insert a tag showing the selection into the input.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F8955c94468d735f35312194b5c5604556d98157a.DUovlT07.png&w=1536&h=840&f=png)

### Type to filter and select

Users can type when focused on an input to filter the list to match exactly what they’re looking for. Active descendant will always land on the first item, and will be the closest match to what the user has typed. Hitting enter will select the first item unless the user traverses the list with up and down arrow keys.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F43c0fd8ebbe1abdf22a381e5694bc2d8fd073e5c.DwEmaWsp.png&w=1536&h=668&f=png)

### Secondary action

A tag picker provides a secondary action slot for extra functionality if needed. An example would be the option to “Clear all” tags within the input.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fab2a2b31f50a8abb2cdac6c6c22333be7a2168d2.D5ffr1pr.png&w=1536&h=440&f=png)

* * *

## Layout

### Wrapping tags

By default, tags that get inserted to the input wrap and will make the height grow to fit the content. Text within tags themselves can truncate, although it’s not provided out of the box as it is heavily opinionated by the product.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2F74c324d375e9f5fa24162cceee235d4d792b6250.Drylv_gE.png&w=1536&h=440&f=png)

### Truncating text in tags

If truncating is needed to fit in more content, a max width can be assigned so that if text in a tag exceeds it, it will truncate.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Ff4c3f607927ae6b7bb9caceec4d6b232fbf1c2a3.BJrHdqKg.png&w=1536&h=440&f=png)

* * *

## Accessibility

### Provide a clear name for the input

Use `aria-label` on `TagPickerInput` to provide an accessible name for the input. This attribute helps screen readers understand the purpose of the input.

### Deletion interaction

When `TagPickerInput` is focused, pressing Backspace will remove the last tag. This behavior should be communicated to the user to avoid confusion.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Fe2b44cfbc5aa0f4002b96da10247797a6509ca8a.BxkV7rlO.png&w=1536&h=440&f=png)
