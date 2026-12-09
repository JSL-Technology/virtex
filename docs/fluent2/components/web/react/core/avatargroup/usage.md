<!-- Source: https://fluent2.microsoft.design/components/web/react/core/avatargroup/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Avatar group Preview

An avatar group shows multiple [avatars](https://fluent2.microsoft.design/components/web/react/core/avatar/usage).

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/54oop8?file=/example.tsx)

## Resources

[

Avatar group storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-avatargroup--docs)

[

Avatar group migration storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/concepts-migration-from-v8-components-avatargroup-migration--docs)

* * *

## Types

 ![Avatar spread](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Favatargroup1.BqFTJ5cZ.webp&w=728&h=480&f=png)

Avatar spread

The avatar spread is the default configuration for multiple avatars.

 ![Avatar stack](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Favatargroup2.B3d57FOG.webp&w=728&h=480&f=png)

Avatar stack

The avatar stack is a more condensed configuration in which the avatars overlap each other.

 ![](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Favatargroup3.C0dON6VR.webp&w=728&h=480&f=png)

Avatar pie

The avatar pie shows two to three avatars in a single circular container. It’s used in cases where space is extremely limited, like the Teams group chats.

* * *

## Behavior

### Overflow

If there are more than five people or groups to represent, the fifth avatar slot can show an overflow avatar to indicate an exact number of associated entities. Single avatars are not always interactive and may not receive focus. However, overflow avatars can generally display a popup menu with a detailed list of people.

 ![Overflow](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Favatargroup4.B7IYYyFL.webp&w=1536&h=840&f=png)

### Activity and presence

Both the avatar spread and stack support displaying activity rings. The spread can also display presence badges.

The avatar pie can’t display activity or presence.

 ![Activity and presence](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Favatargroup5.C6dURfjZ.webp&w=1536&h=440&f=png)

* * *

## Accessibility

It may be difficult for people with visibility impairments to perceive the icon in presence badges on medium avatars (32 pixels) and smaller. Where possible, accompany these avatars with a text representation of their status, like a tooltip.

By default, avatars are static elements that don’t have states built in. However, if you include additional interactions to provide more context or information, be sure to author in states and keyboarding interactions.

Be sure to include a tab index so that the interaction the avatar enables is accessible to people navigating via keyboard.
