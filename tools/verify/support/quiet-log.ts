/**
 * Un verificador dice qué falló; cada petición correcta que hizo tapaba esa frase con treinta líneas. Se
 * importa antes que la aplicación, que lee el nivel al cargarse. Para verlo todo: `LOG_LEVEL=debug`.
 */
process.env.LOG_LEVEL ??= 'error';
