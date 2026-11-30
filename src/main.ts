import "dotenv/config";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";
import { corsOptions } from "./config/cors";
import { version } from "../package.json";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // Rahti routes traffic through one proxy. Trusting it makes req.ip the
  // client address, which the rate limits on the auth routes rely on.
  app.set("trust proxy", 1);
  app.setGlobalPrefix("api");
  app.enableCors(corsOptions);

  if (process.env.ENABLE_SWAGGER === "true") {
    const config = new DocumentBuilder()
      .setTitle("REST API Docs")
      .setVersion(version)
      .addBearerAuth(
        { type: "http", scheme: "bearer", bearerFormat: "JWT" },
        "bearerAuth"
      )
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup("docs", app, document, {
      jsonDocumentUrl: "docs.json",
    });
  }
  const port = Number(process.env.PORT) || 3000;
  await app.listen(port);
  console.log(`Server running on port ${port}`);
}

bootstrap().catch((err: unknown) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
