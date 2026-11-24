import { MeowBackend } from "meowapps/functions";

export class AppRoutes {
  static async sayHello(httpRequest, httpResponse, { shopId }) {
    httpResponse.json({
      shopId,
      planName: await MeowBackend.getPlan(shopId),
      serverTime: new Date().toISOString(),
    });
  }
}
