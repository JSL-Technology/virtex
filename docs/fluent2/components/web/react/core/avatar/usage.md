<!-- Source: https://fluent2.microsoft.design/components/web/react/core/avatar/usage/ -->
<!-- Fluent 2 Design System — Microsoft. Retrieved 2026-12-09. -->

# Avatar Preview

An avatar shows an image or text to represent a person or group as well as give additional information like their status and activity.

If you need to represent many avatars, try [avatar group](https://fluent2.microsoft.design/components/web/react/core/avatargroup/usage).

Loading...

[Open in CodeSandbox](https://codesandbox.io/s/2uqj81?file=/example.tsx)

## Resources

[

Avatar storybook  
React guidance

](https://react.fluentui.dev/?path=/docs/components-avatar--docs)

[

Avatar storybook  
Web Components guidance

](https://web-components.fluentui.dev/?path=/docs/components-avatar--docs)

* * *

## Types

 ![Avatar - standard](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Favatar1.BNTncRZH.webp&w=728&h=480&f=png)

Standard

Standard avatars are circular containers that generally represent an individual.

 ![Avatar - Group](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Favatar2.DBs76UaB.webp&w=728&h=480&f=png)

Group

Group avatars are square containers and represent many people, like teams, organizations, or companies.

* * *

## Behavior

Avatars can include presence badges to indicate the status of an associated person.

 ![Behavior - presence badges](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Favatar3.GJLNnqql.webp&w=1536&h=440&f=png)

Avatars can include activity rings to indicate when a person is currently collaborating in a shared activity, like speaking in a Teams call or typing in an Office document.

 ![Behavior - presence badges](https://fluent2.microsoft.design/_image?href=https%3A%2F%2Ffluent2websitecdn.azureedge.net%2Fcdn%2Favatar4.DBOI5b1Y.webp&w=1536&h=440&f=png)

* * *

## Accessibility

It may be difficult for people with visibility impairments to perceive the icon in presence badges on medium avatars (32px) and smaller. Where possible, accompany these avatars with a textual representation of their status, like a [tooltip](https://fluent2.microsoft.design/components/web/react/core/tooltip/usage).

By default, avatars are static elements that don’t have states built in. However, if you include additional interactions to provide more context or information, be sure to author in states and keyboarding interactions.

Be sure to include a tab index so that the interaction the avatar enables is accessible to people navigating via keyboard.
